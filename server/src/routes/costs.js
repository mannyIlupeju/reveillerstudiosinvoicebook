import { Router } from 'express';
import { z } from 'zod';
import { q, one, tx, newId } from '../db.js';
import { ah, parse, HttpError, audit, today, money, DATE_RE } from '../util.js';
import { requireRole } from '../auth.js';
import { rateFor } from '../fx.js';
import { COST_CATEGORIES, BOOKS_CATEGORY, FROM_BOOKS, LINE_TOTAL_SQL, LINE_CAD_SQL, lineTotals } from '../costing.js';

const r = Router();

const SELECT_LINES = `
  SELECT c.*, s.name AS supplier_name, ${LINE_TOTAL_SQL()} AS total_cents, ${LINE_CAD_SQL()} AS total_cad_cents,
         t.amount_cents AS txn_amount_cents, t.date AS txn_date
  FROM run_costs c JOIN production_runs r ON r.id = c.run_id
  LEFT JOIN suppliers s ON s.id = c.supplier_id
  LEFT JOIN transactions t ON t.id = c.txn_id`;

async function getRun(id) {
  const run = await one('SELECT * FROM production_runs WHERE id = $1', [id]);
  if (!run) throw new HttpError(404, 'Production run not found.');
  return run;
}

// Everything the cost sheet page needs for one run.
r.get('/runs/:id/costs', ah(async (req, res) => {
  const run = await getRun(req.params.id);
  const lines = await q(`${SELECT_LINES} WHERE c.run_id = $1 ORDER BY c.created_at`, [run.id]);
  // Expenses already in the books for this run that aren't on the cost sheet yet.
  const unlinked = await q(
    `SELECT t.id, t.date, t.amount_cents, t.party, t.description, t.category, t.original_amount_cents, t.original_currency, t.fx_rate, t.run_payment
     FROM transactions t WHERE t.run_id = $1 AND t.type = 'EXPENSE' AND NOT EXISTS (SELECT 1 FROM run_costs c WHERE c.txn_id = t.id)
     ORDER BY t.date`, [run.id]);
  res.json({ lines, unlinked, categories: COST_CATEGORIES });
}));

const lineBody = z.object({
  category: z.enum(COST_CATEGORIES),
  description: z.string().trim().max(300).default(''),
  supplierId: z.string().nullable().default(null),
  basis: z.enum(['RUN', 'UNIT']).default('RUN'),
  quantity: z.number().positive().max(1e9).default(1),
  unit: z.string().trim().max(20).default(''),
  unitPriceCents: z.number().nonnegative().max(1e10),
  currency: z.enum(['CAD', 'USD']).default('CAD'),
  wastePct: z.number().min(0).max(100).default(0),
  stage: z.enum(['ESTIMATE', 'ACTUAL']).default('ACTUAL'),
  date: z.string().regex(DATE_RE).default(() => today()),
  notes: z.string().max(2000).default(''),
  recordInBooks: z.boolean().default(false),
});

// Bank of Canada rate on the line's date. If the feed can't be reached (or the date is in the
// future), use the most recent rate already saved rather than refusing the cost.
async function rateOf(currency, date) {
  if (currency === 'CAD') return null;
  try {
    return (await rateFor(currency, date)).rate;
  } catch (e) {
    const last = await one('SELECT rate FROM fx_rates WHERE currency = $1 ORDER BY (date <= $2) DESC, date DESC LIMIT 1', [currency, date]);
    if (last) return Number(last.rate);
    throw e;
  }
}
async function checkSupplier(id) {
  if (id && !(await one('SELECT id FROM suppliers WHERE id = $1', [id]))) throw new HttpError(400, 'That supplier no longer exists.');
}

// Put a cost into the books as an expense tagged to the run (or bring the linked expense up to date).
async function syncToBooks(lineId, userId, c) {
  const line = await one(`${SELECT_LINES} WHERE c.id = $1`, [lineId], c);
  if (line.stage !== 'ACTUAL') throw new HttpError(400, 'Only actual costs can go in the books. Mark it as actual first.');
  if (line.totalCadCents <= 0) throw new HttpError(400, 'This cost is $0, so there’s nothing to record.');
  const run = await one('SELECT name FROM production_runs WHERE id = $1', [line.runId], c);
  const usd = line.currency !== 'CAD';
  const vals = [line.totalCadCents, line.date, line.supplierName || line.category, BOOKS_CATEGORY[line.category] || 'Production & Manufacturing',
    `${run.name}: ${line.description || line.category}`, line.runId, line.supplierId, usd ? line.totalCents : null, usd ? line.currency : null, usd ? line.fxRate : null];
  if (line.txnId) {
    await q(`UPDATE transactions SET amount_cents=$2, date=$3, party=$4, category=$5, description=$6, run_id=$7, supplier_id=$8,
               original_amount_cents=$9, original_currency=$10, fx_rate=$11, updated_at=now() WHERE id=$1`, [line.txnId, ...vals], c);
    return line.txnId;
  }
  const id = newId();
  await q(`INSERT INTO transactions (id, type, amount_cents, date, party, category, description, line, run_id, supplier_id,
             original_amount_cents, original_currency, fx_rate, source, created_by_id)
           VALUES ($1,'EXPENSE',$2,$3,$4,$5,$6,(SELECT line FROM production_runs WHERE id=$7),$7,$8,$9,$10,$11,'APP',$12)`, [id, ...vals, userId], c);
  await q('UPDATE run_costs SET txn_id = $2 WHERE id = $1', [lineId, id], c);
  return id;
}

r.post('/runs/:id/costs', requireRole('EDITOR'), ah(async (req, res) => {
  const run = await getRun(req.params.id);
  const b = parse(lineBody, req.body);
  await checkSupplier(b.supplierId);
  const fx = await rateOf(b.currency, b.date);
  const id = newId();
  await tx(async (c) => {
    await q(`INSERT INTO run_costs (id, run_id, category, description, supplier_id, basis, quantity, unit, unit_price_cents, currency, waste_pct, fx_rate, stage, date, notes, created_by_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [id, run.id, b.category, b.description, b.supplierId, b.basis, b.quantity, b.unit, Math.round(b.unitPriceCents * 100) / 100, b.currency, b.wastePct, fx, b.stage, b.date, b.notes, req.user.id], c);
    if (b.recordInBooks) await syncToBooks(id, req.user.id, c);
  });
  const line = await one(`${SELECT_LINES} WHERE c.id = $1`, [id]);
  await audit(req.user.id, 'create', 'run_cost', id, `Cost sheet for “${run.name}”: ${b.category} ${money(line.totalCadCents)}${b.recordInBooks ? ' (also in the books)' : ''}`);
  res.status(201).json({ line });
}));

r.patch('/costs/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const prev = await one('SELECT * FROM run_costs WHERE id = $1', [req.params.id]);
  if (!prev) throw new HttpError(404, 'Cost line not found.');
  const b = parse(lineBody.partial(), req.body);
  const next = { ...prev, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  if (b.unitPriceCents !== undefined) next.unitPriceCents = Math.round(b.unitPriceCents * 100) / 100;
  await checkSupplier(next.supplierId);
  if (prev.txnId && next.stage === 'ESTIMATE') throw new HttpError(400, 'This cost is already in the books, so it has to stay actual.');
  const fx = next.currency === prev.currency && next.date === prev.date ? prev.fxRate : await rateOf(next.currency, next.date);
  await tx(async (c) => {
    await q(`UPDATE run_costs SET category=$2, description=$3, supplier_id=$4, basis=$5, quantity=$6, unit=$7, unit_price_cents=$8, currency=$9,
               waste_pct=$10, fx_rate=$11, stage=$12, date=$13, notes=$14, updated_at=now() WHERE id=$1`,
      [prev.id, next.category, next.description, next.supplierId, next.basis, next.quantity, next.unit, next.unitPriceCents, next.currency,
        next.wastePct, fx, next.stage, next.date, next.notes], c);
    if (prev.txnId || b.recordInBooks) await syncToBooks(prev.id, req.user.id, c);
  });
  const line = await one(`${SELECT_LINES} WHERE c.id = $1`, [prev.id]);
  await audit(req.user.id, 'update', 'run_cost', prev.id, `Edited cost: ${line.category} ${money(line.totalCadCents)}${line.txnId ? ' (books updated)' : ''}`);
  res.json({ line });
}));

// Record (or re-sync) one cost in the books.
r.post('/costs/:id/record', requireRole('EDITOR'), ah(async (req, res) => {
  const prev = await one('SELECT * FROM run_costs WHERE id = $1', [req.params.id]);
  if (!prev) throw new HttpError(404, 'Cost line not found.');
  await tx((c) => syncToBooks(prev.id, req.user.id, c));
  const line = await one(`${SELECT_LINES} WHERE c.id = $1`, [prev.id]);
  await audit(req.user.id, 'create', 'transaction', line.txnId, `Recorded ${line.category} ${money(line.totalCadCents)} from the cost sheet`);
  res.json({ line });
}));

r.delete('/costs/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const alsoBooks = req.query.books === '1';
  const line = await one(`${SELECT_LINES} WHERE c.id = $1`, [req.params.id]);
  if (!line) throw new HttpError(404, 'Cost line not found.');
  await tx(async (c) => {
    await q('DELETE FROM run_costs WHERE id = $1', [line.id], c);
    if (alsoBooks && line.txnId) await q('DELETE FROM transactions WHERE id = $1', [line.txnId], c);
  });
  await audit(req.user.id, 'delete', 'run_cost', line.id, `Removed ${line.category} ${money(line.totalCadCents)} from a cost sheet${alsoBooks && line.txnId ? ' and the books' : ''}`);
  res.json({ ok: true });
}));

// Bring expenses already recorded against the run onto its cost sheet, linked so they aren't counted twice.
r.post('/runs/:id/costs/import', requireRole('EDITOR'), ah(async (req, res) => {
  const run = await getRun(req.params.id);
  const { ids } = parse(z.object({ ids: z.array(z.string()).min(1).max(500) }), req.body);
  let added = 0;
  await tx(async (c) => {
    for (const tid of ids) {
      const t = await one(`SELECT * FROM transactions t WHERE t.id = $1 AND t.run_id = $2 AND t.type = 'EXPENSE'
                           AND NOT EXISTS (SELECT 1 FROM run_costs c WHERE c.txn_id = t.id)`, [tid, run.id], c);
      if (!t) continue;
      const usd = t.originalCurrency === 'USD' && t.originalAmountCents;
      const label = t.runPayment === 'DEPOSIT' ? 'Deposit' : t.runPayment === 'FINAL' ? 'Final payment' : '';
      await q(`INSERT INTO run_costs (id, run_id, category, description, supplier_id, basis, quantity, unit, unit_price_cents, currency, fx_rate, stage, date, txn_id, created_by_id)
               VALUES ($1,$2,$3,$4,$5,'RUN',1,'',$6,$7,$8,'ACTUAL',$9,$10,$11)`,
        [newId(), run.id, FROM_BOOKS[t.category] || 'Other', [label, t.description || t.party].filter(Boolean).join(': ').slice(0, 300), t.supplierId,
          usd ? t.originalAmountCents : t.amountCents, usd ? 'USD' : 'CAD', usd ? (t.fxRate || t.amountCents / t.originalAmountCents) : null, t.date, t.id, req.user.id], c);
      added += 1;
    }
  });
  await audit(req.user.id, 'import', 'run_cost', run.id, `Added ${added} recorded expense${added === 1 ? '' : 's'} to the cost sheet for “${run.name}”`);
  res.json({ added });
}));

// Sellable units, selling price and target margin used for the per-unit maths.
r.put('/runs/:id/costing', requireRole('EDITOR'), ah(async (req, res) => {
  const run = await getRun(req.params.id);
  const b = parse(z.object({
    sellableUnits: z.number().int().positive().max(1e7).nullable().optional(),
    retailPriceCents: z.number().int().nonnegative().max(1e9).nullable().optional(),
    wholesalePriceCents: z.number().int().nonnegative().max(1e9).nullable().optional(),
    targetMarginPct: z.number().min(0).max(95).optional(),
  }), req.body);
  if (b.sellableUnits && b.sellableUnits > run.units) throw new HttpError(400, `Sellable units can’t be more than the ${run.units} units in the run.`);
  await q(`UPDATE production_runs SET sellable_units = $2, retail_price_cents = $3, wholesale_price_cents = $4, target_margin_pct = $5 WHERE id = $1`,
    [run.id, b.sellableUnits !== undefined ? b.sellableUnits : run.sellableUnits, b.retailPriceCents !== undefined ? b.retailPriceCents : run.retailPriceCents,
      b.wholesalePriceCents !== undefined ? b.wholesalePriceCents : run.wholesalePriceCents, b.targetMarginPct ?? Number(run.targetMarginPct)]);
  res.json({ ok: true });
}));

export default r;
