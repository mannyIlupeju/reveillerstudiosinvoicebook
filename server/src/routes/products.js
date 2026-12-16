// Products in a drop and where each one is in production. Each stage works itself out from CRM data
// (runs, payments, Shopify, marketing) and can be overridden by hand. Target dates count back from launch.
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { q, one, newId, tx, pool } from '../db.js';
import { ah, parse, HttpError, audit, today, DATE_RE } from '../util.js';
import { requireRole } from '../auth.js';

export const STAGES = [
  { key: 'idea', label: 'Idea', short: 'Idea', lead: 150 },
  { key: 'search', label: 'Supplier found', short: 'Supplier', lead: 130 },
  { key: 'sample', label: 'Sample in production', short: 'Sample', lead: 105 },
  { key: 'approved', label: 'Sample approved', short: 'Approved', lead: 85 },
  { key: 'deposit', label: 'Deposit paid', short: 'Deposit', lead: 75 },
  { key: 'production', label: 'Bulk in production', short: 'Making', lead: 70 },
  { key: 'bulkpaid', label: 'Bulk paid', short: 'Paid', lead: 35 },
  { key: 'shipped', label: 'Shipped', short: 'Shipped', lead: 30 },
  { key: 'received', label: 'Bulk received', short: 'Received', lead: 21 },
  { key: 'live', label: 'Live on Shopify', short: 'Live', lead: 7 },
  { key: 'marketing', label: 'Marketing started', short: 'Marketing', lead: 28 },
];
const KEYS = STAGES.map((s) => s.key);
const KINDS = ['Garment', 'Accessory', 'Labels & trims'];
const addDays = (d, n) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const minDate = (xs) => xs.filter(Boolean).sort()[0] || null;

/** What the data says about each stage: { stage: date-or-true } for the ones it can tell are done. */
function autoStages(p, runs, pays, shop, steps) {
  const a = {};
  a.idea = minDate([p.createdAt.toISOString().slice(0, 10), ...runs.map((r) => r.date)]);
  const withSupplier = runs.filter((r) => r.supplierId);
  if (withSupplier.length) a.search = minDate(withSupplier.map((r) => r.date)) || true;
  const samples = runs.filter((r) => r.runRole === 'SAMPLE');
  const samplePays = pays.filter((x) => samples.some((r) => r.id === x.runId));
  if (samplePays.length) a.sample = minDate(samplePays.map((x) => x.date));
  const bulk = runs.filter((r) => r.runRole === 'BULK');
  const dep = pays.find((x) => x.runPayment === 'DEPOSIT' && bulk.some((r) => r.id === x.runId));
  const fin = pays.find((x) => x.runPayment === 'FINAL' && bulk.some((r) => r.id === x.runId));
  if (dep) a.deposit = dep.date;
  if (bulk.some((r) => r.status === 'In progress' || r.status === 'Closed') && (dep || fin)) a.production = dep?.date || fin.date;
  if (fin) a.bulkpaid = fin.date;
  if (bulk.length && bulk.every((r) => r.status === 'Closed')) a.received = true;
  if (shop?.status === 'ACTIVE') a.live = true;
  const liveSteps = steps.filter((m) => ['Live', 'Done'].includes(m.status));
  if (liveSteps.length) a.marketing = minDate(liveSteps.map((m) => m.dueDate)) || true;
  return a;
}

export async function productsForDrop(dropId) {
  const drop = await one('SELECT * FROM drops WHERE id = $1', [dropId]);
  if (!drop) throw new HttpError(404, 'Drop not found.');
  const products = await q(`SELECT id, drop_id, name, kind, shopify_product_id, notes, sort, created_at, image_type IS NOT NULL AS has_image, image_at
    FROM drop_products WHERE drop_id = $1 ORDER BY sort, created_at`, [dropId]);
  if (!products.length) return { drop, products: [] };
  const ids = products.map((p) => p.id);
  const runs = await q(`SELECT r.id, r.name, r.status, r.date, r.supplier_id, r.product_id, r.run_role, r.quoted_amount_cents, r.quoted_currency, s.name AS supplier_name
    FROM production_runs r LEFT JOIN suppliers s ON s.id = r.supplier_id WHERE r.product_id = ANY($1) ORDER BY r.date`, [ids]);
  const pays = runs.length ? await q(`SELECT id, run_id, run_payment, date, amount_cents, original_amount_cents, original_currency FROM transactions
    WHERE run_id = ANY($1) AND type = 'EXPENSE' ORDER BY date`, [runs.map((r) => r.id)]) : [];
  const overrides = await q('SELECT * FROM product_stages WHERE product_id = ANY($1)', [ids]);
  const shopIds = products.map((p) => p.shopifyProductId).filter(Boolean);
  const shop = shopIds.length ? await q(`SELECT shopify_product_id, max(product_title) AS title, max(product_status) AS status, max(image_url) AS image_url, sum(quantity)::int AS quantity
    FROM inventory_items WHERE shopify_product_id = ANY($1) AND NOT removed GROUP BY shopify_product_id`, [shopIds]) : [];
  const steps = await q(`SELECT id, title, status, due_date, product_id FROM marketing_steps WHERE product_id = ANY($1)`, [ids]);
  const t = today();

  const out = products.map((p) => {
    const myRuns = runs.filter((r) => r.productId === p.id);
    const myShop = shop.find((s) => s.shopifyProductId === p.shopifyProductId) || null;
    const auto = autoStages(p, myRuns, pays.filter((x) => myRuns.some((r) => r.id === x.runId)), myShop, steps.filter((m) => m.productId === p.id));
    const ov = Object.fromEntries(overrides.filter((o) => o.productId === p.id).map((o) => [o.stage, o]));
    // A stage counts as done if the data says so, it was ticked by hand, or a later production stage is done.
    // Going live and marketing can happen before bulk arrives, so they don't imply the stages before them.
    const raw = KEYS.map((k) => (ov[k]?.state === 'done' ? true : ov[k]?.state === 'not' ? false : !!auto[k]));
    const lastDone = raw.slice(0, KEYS.indexOf('received') + 1).lastIndexOf(true);
    const stages = STAGES.map((s, i) => {
      const o = ov[s.key];
      const implied = !raw[i] && i < lastDone && o?.state !== 'not';
      const done = raw[i] || implied;
      const target = o?.targetDate || (drop.launchDate ? addDays(drop.launchDate, -s.lead) : null);
      const date = o?.state === 'done' ? o.doneOn : typeof auto[s.key] === 'string' ? auto[s.key] : null;
      return {
        key: s.key, label: s.label, short: s.short, done, date: done ? date : null, target, targetSet: !!o?.targetDate,
        source: o && o.state !== 'auto' ? 'manual' : auto[s.key] ? 'auto' : implied ? 'implied' : null,
        state: o?.state || 'auto', note: o?.note || '', late: !done && !!target && target < t,
      };
    });
    const current = stages.findIndex((s) => !s.done);
    return {
      ...p, stages, current: current === -1 ? STAGES.length : current,
      progress: Math.round((stages.filter((s) => s.done).length / STAGES.length) * 100),
      late: stages.some((s) => s.late),
      runs: myRuns.map((r) => ({ id: r.id, name: r.name, status: r.status, role: r.runRole, supplierName: r.supplierName, paid: pays.filter((x) => x.runId === r.id).reduce((a, x) => a + Number(x.amountCents), 0) })),
      shopify: myShop,
      imageUrl: p.hasImage ? `/api/product-images/${p.id}?v=${new Date(p.imageAt).getTime()}` : myShop?.imageUrl || null,
      marketing: steps.filter((m) => m.productId === p.id).map((m) => ({ id: m.id, title: m.title, status: m.status, dueDate: m.dueDate })),
    };
  });
  return { drop, products: out };
}

const r = Router();

r.get('/drops/:id/products', ah(async (req, res) => {
  const { drop, products } = await productsForDrop(req.params.id);
  const allRuns = await q(`SELECT r.id, r.name, r.status, r.product_id, r.run_role, s.name AS supplier_name FROM production_runs r
    LEFT JOIN suppliers s ON s.id = r.supplier_id ORDER BY r.date DESC`);
  const shopProducts = await q(`SELECT shopify_product_id AS id, max(product_title) AS title, max(product_status) AS status FROM inventory_items
    WHERE NOT removed GROUP BY shopify_product_id ORDER BY 2`);
  res.json({ drop, products, stages: STAGES, kinds: KINDS, runs: allRuns, shopProducts, today: today() });
}));

const productBody = z.object({
  name: z.string().trim().min(1, 'Give the product a name.').max(120),
  kind: z.enum(KINDS).default('Garment'),
  notes: z.string().max(2000).default(''),
  shopifyProductId: z.string().max(80).nullable().optional(),
  runs: z.array(z.object({ id: z.string(), role: z.enum(['SAMPLE', 'BULK']) })).max(20).optional(),
});

async function setRuns(productId, runs, c) {
  if (!runs) return;
  await q('UPDATE production_runs SET product_id = NULL, run_role = NULL WHERE product_id = $1', [productId], c);
  for (const x of runs) {
    const row = await one('UPDATE production_runs SET product_id = $2, run_role = $3 WHERE id = $1 RETURNING id', [x.id, productId, x.role], c);
    if (!row) throw new HttpError(400, 'One of those production runs no longer exists.');
  }
}

r.post('/drops/:id/products', requireRole('EDITOR'), ah(async (req, res) => {
  const b = parse(productBody, req.body);
  if (!(await one('SELECT id FROM drops WHERE id = $1', [req.params.id]))) throw new HttpError(404, 'Drop not found.');
  const id = newId();
  await tx(async (c) => {
    const { n } = await one('SELECT COALESCE(max(sort), 0) + 1 AS n FROM drop_products WHERE drop_id = $1', [req.params.id], c);
    await q('INSERT INTO drop_products (id, drop_id, name, kind, notes, shopify_product_id, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, req.params.id, b.name, b.kind, b.notes, b.shopifyProductId ?? null, n], c);
    await setRuns(id, b.runs, c);
  });
  await audit(req.user.id, 'create', 'drop_product', id, `Product “${b.name}” added to a drop`);
  res.status(201).json({ id });
}));

r.patch('/products/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const p = await one('SELECT * FROM drop_products WHERE id = $1', [req.params.id]);
  if (!p) throw new HttpError(404, 'Product not found.');
  const b = parse(productBody.partial().extend({ sort: z.number().int().optional() }), req.body);
  await tx(async (c) => {
    await q('UPDATE drop_products SET name=$2, kind=$3, notes=$4, shopify_product_id=$5, sort=$6 WHERE id=$1',
      [p.id, b.name ?? p.name, b.kind ?? p.kind, b.notes ?? p.notes, b.shopifyProductId !== undefined ? b.shopifyProductId : p.shopifyProductId, b.sort ?? p.sort], c);
    await setRuns(p.id, b.runs, c);
  });
  res.json({ ok: true });
}));

r.delete('/products/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const p = await one('DELETE FROM drop_products WHERE id = $1 RETURNING name', [req.params.id]);
  if (!p) throw new HttpError(404, 'Product not found.');
  await audit(req.user.id, 'delete', 'drop_product', req.params.id, `Removed product “${p.name}” from a drop`);
  res.json({ ok: true });
}));

const stageBody = z.object({
  state: z.enum(['auto', 'done', 'not']).optional(),
  doneOn: z.string().regex(DATE_RE).nullable().optional(),
  targetDate: z.string().regex(DATE_RE).nullable().optional(),
  note: z.string().max(500).optional(),
});
async function upsertStage(productId, stage, b, c) {
  const cur = await one('SELECT * FROM product_stages WHERE product_id = $1 AND stage = $2', [productId, stage], c);
  const n = { state: b.state ?? cur?.state ?? 'auto', doneOn: b.doneOn !== undefined ? b.doneOn : cur?.doneOn ?? null,
    targetDate: b.targetDate !== undefined ? b.targetDate : cur?.targetDate ?? null, note: b.note ?? cur?.note ?? '' };
  if (n.state === 'done' && !n.doneOn) n.doneOn = today();
  if (n.state !== 'done') n.doneOn = null;
  await q(`INSERT INTO product_stages (product_id, stage, state, done_on, target_date, note) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (product_id, stage) DO UPDATE SET state=$3, done_on=$4, target_date=$5, note=$6`, [productId, stage, n.state, n.doneOn, n.targetDate, n.note], c);
}

r.put('/products/:id/stages/:stage', requireRole('EDITOR'), ah(async (req, res) => {
  if (!KEYS.includes(req.params.stage)) throw new HttpError(404, 'Unknown stage.');
  const p = await one('SELECT * FROM drop_products WHERE id = $1', [req.params.id]);
  if (!p) throw new HttpError(404, 'Product not found.');
  const b = parse(stageBody, req.body);
  await upsertStage(p.id, req.params.stage, b);
  if (b.state) await audit(req.user.id, 'update', 'drop_product', p.id, `“${p.name}”: ${STAGES.find((s) => s.key === req.params.stage).label} ${b.state === 'done' ? 'ticked' : b.state === 'not' ? 'unticked' : 'set to automatic'}`);
  res.json({ ok: true });
}));

// Board drag: the product is now at `stage`. Tick what came before, untick the rest, and leave
// anything the data already agrees with on automatic.
r.post('/products/:id/move', requireRole('EDITOR'), ah(async (req, res) => {
  const { stage } = parse(z.object({ stage: z.enum([...KEYS, 'done']) }), req.body);
  const p = await one('SELECT * FROM drop_products WHERE id = $1', [req.params.id]);
  if (!p) throw new HttpError(404, 'Product not found.');
  const { products } = await productsForDrop(p.dropId);
  const cur = products.find((x) => x.id === p.id);
  const to = stage === 'done' ? KEYS.length : KEYS.indexOf(stage);
  await tx(async (c) => {
    for (const [i, s] of cur.stages.entries()) {
      const want = i < to;
      const autoSays = s.source === 'auto' || (s.source === 'implied');
      if (s.state !== 'auto' && want === (s.state === 'done')) continue;
      if (s.state === 'auto' && want === s.done) continue;
      if (want && autoSays) { await upsertStage(p.id, s.key, { state: 'auto' }, c); continue; }
      await upsertStage(p.id, s.key, { state: want ? 'done' : 'not' }, c);
    }
  });
  await audit(req.user.id, 'update', 'drop_product', p.id, `Moved “${p.name}” to ${stage === 'done' ? 'complete' : STAGES[to].label}`);
  res.json({ ok: true });
}));

// ---------- product picture ----------
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
r.put('/products/:id/image', requireRole('EDITOR'), upload.single('file'), ah(async (req, res) => {
  const f = req.file;
  if (!f) throw new HttpError(400, 'No picture was attached.');
  if (!PHOTO_TYPES.includes(f.mimetype)) throw new HttpError(400, 'Pictures must be JPG, PNG or WebP.');
  const p = await one('UPDATE drop_products SET image = $2, image_type = $3, image_at = now() WHERE id = $1 RETURNING id', [req.params.id, f.buffer, f.mimetype]);
  if (!p) throw new HttpError(404, 'Product not found.');
  res.json({ ok: true });
}));
r.delete('/products/:id/image', requireRole('EDITOR'), ah(async (req, res) => {
  await q('UPDATE drop_products SET image = NULL, image_type = NULL, image_at = NULL WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));
r.get('/product-images/:id', ah(async (req, res) => {
  const { rows } = await pool.query('SELECT image, image_type FROM drop_products WHERE id = $1 AND image IS NOT NULL', [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'No picture.');
  res.set('Content-Type', rows[0].image_type);
  res.set('Cache-Control', 'private, max-age=604800, immutable');
  res.set('X-Content-Type-Options', 'nosniff');
  res.send(rows[0].image);
}));

export default r;
