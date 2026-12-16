import { Router } from 'express';
import { z } from 'zod';
import { q, one, newId } from '../db.js';
import { ah, parse, HttpError, audit, today, DATE_RE } from '../util.js';
import { requireRole } from '../auth.js';
import { weekSummary, digestHtml, sendDigest, emailConfigured } from '../digest.js';
import { notify } from '../notify.js';

const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
async function tellOwner(actor, ownerId, title, dueDate, where, link, entity, entityId) {
  if (!ownerId) return;
  await notify([ownerId], { kind: 'assigned', title: `${actor.name} assigned you: ${title}`, body: `${where}${dueDate ? ` · due ${fmtDay(dueDate)}` : ''}`, link, actorId: actor.id, entity, entityId });
}

export const DROP_STATUSES = ['Planning', 'In progress', 'Launched', 'Cancelled'];
export const ITEM_KINDS = ['Product', 'Trims & packaging', 'Content & shoot', 'Website & shop', 'Operations', 'Other'];
export const ITEM_STATUSES = ['Not started', 'In progress', 'Waiting', 'Blocked', 'Done'];
export const PURPOSES = ['Awareness', 'Desire', 'Product education', 'Social proof', 'Community', 'Conversion', 'Retention'];
export const STEP_STATUSES = ['Idea', 'Planned', 'In production', 'Scheduled', 'Live', 'Done', 'Cancelled'];
export const CHANNELS = ['Instagram', 'TikTok', 'Email', 'Website', 'Paid ads', 'Pop-up / event', 'Press / PR', 'Partners', 'Other'];
export const FORMATS = ['Post', 'Carousel', 'Reel / video', 'Story', 'Email', 'Shoot', 'Lookbook', 'Ad', 'Event', 'Press release', 'Other'];

const r = Router();
const optDate = z.string().regex(DATE_RE).nullable().optional();
const optId = z.string().nullable().optional();

async function exists(table, id, label) {
  if (id && !(await one(`SELECT id FROM ${table} WHERE id = $1`, [id]))) throw new HttpError(400, `That ${label} no longer exists.`);
}

// Teammates who can own a task (names only, for pickers).
r.get('/team', ah(async (_req, res) => res.json({ team: await q(`SELECT id, name, role FROM users WHERE active ORDER BY name`) })));

// ---------- drops ----------
const dropBody = z.object({
  name: z.string().trim().min(1, 'Give the drop a name.').max(120),
  launchDate: optDate,
  status: z.enum(DROP_STATUSES).optional(),
  goal: z.string().max(1000).optional(),
  notes: z.string().max(4000).optional(),
});
r.get('/drops', ah(async (_req, res) => {
  const drops = await q(`SELECT d.*,
      (SELECT count(*)::int FROM launch_items i WHERE i.drop_id = d.id) AS item_count,
      (SELECT count(*)::int FROM launch_items i WHERE i.drop_id = d.id AND i.status = 'Done') AS items_done,
      (SELECT count(*)::int FROM marketing_steps m WHERE m.drop_id = d.id AND m.status <> 'Cancelled') AS step_count,
      (SELECT count(*)::int FROM marketing_steps m WHERE m.drop_id = d.id AND m.status IN ('Live','Done')) AS steps_done
    FROM drops d ORDER BY d.launch_date NULLS LAST, d.created_at`);
  res.json({ drops, kinds: ITEM_KINDS, itemStatuses: ITEM_STATUSES, purposes: PURPOSES, stepStatuses: STEP_STATUSES, channels: CHANNELS, formats: FORMATS });
}));
r.post('/drops', requireRole('EDITOR'), ah(async (req, res) => {
  const b = parse(dropBody, req.body);
  const id = newId();
  await q('INSERT INTO drops (id, name, launch_date, status, goal, notes) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, b.name, b.launchDate ?? null, b.status || 'Planning', b.goal || '', b.notes || '']);
  await audit(req.user.id, 'create', 'drop', id, `Added drop “${b.name}”${b.launchDate ? ` launching ${b.launchDate}` : ''}`);
  res.status(201).json({ drop: await one('SELECT * FROM drops WHERE id = $1', [id]) });
}));
r.patch('/drops/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const prev = await one('SELECT * FROM drops WHERE id = $1', [req.params.id]);
  if (!prev) throw new HttpError(404, 'Drop not found.');
  const b = parse(dropBody.partial(), req.body);
  const n = { ...prev, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  await q('UPDATE drops SET name=$2, launch_date=$3, status=$4, goal=$5, notes=$6, updated_at=now() WHERE id=$1', [prev.id, n.name, n.launchDate, n.status, n.goal, n.notes]);
  if (b.launchDate !== undefined && b.launchDate !== prev.launchDate) await logUpdate(req.user.id, `“${n.name}” launch date ${prev.launchDate ? `moved from ${prev.launchDate} to` : 'set to'} ${n.launchDate || 'undecided'}`, { dropId: prev.id });
  await audit(req.user.id, 'update', 'drop', prev.id, `Updated drop “${n.name}”`);
  res.json({ drop: await one('SELECT * FROM drops WHERE id = $1', [prev.id]) });
}));
r.delete('/drops/:id', requireRole('OWNER'), ah(async (req, res) => {
  const d = await one('DELETE FROM drops WHERE id = $1 RETURNING name', [req.params.id]);
  if (!d) throw new HttpError(404, 'Drop not found.');
  await audit(req.user.id, 'delete', 'drop', req.params.id, `Deleted drop “${d.name}” and its launch items`);
  res.json({ ok: true });
}));

// ---------- launch items ----------
const itemBody = z.object({
  dropId: z.string().min(1),
  title: z.string().trim().min(1, 'Say what the item is.').max(200),
  kind: z.enum(ITEM_KINDS).optional(),
  status: z.enum(ITEM_STATUSES).optional(),
  ownerId: optId,
  dueDate: optDate,
  waitingOn: z.string().max(200).optional(),
  runId: optId,
  supplierId: optId,
  notes: z.string().max(4000).optional(),
});
const SELECT_ITEMS = `SELECT i.*, u.name AS owner_name, pr.name AS run_name, pr.status AS run_status, s.name AS supplier_name, d.name AS drop_name, d.launch_date
  FROM launch_items i JOIN drops d ON d.id = i.drop_id
  LEFT JOIN users u ON u.id = i.owner_id LEFT JOIN production_runs pr ON pr.id = i.run_id LEFT JOIN suppliers s ON s.id = i.supplier_id`;
r.get('/launch-items', ah(async (req, res) => {
  const rows = req.query.drop ? await q(`${SELECT_ITEMS} WHERE i.drop_id = $1 ORDER BY i.due_date NULLS LAST, i.created_at`, [req.query.drop])
    : await q(`${SELECT_ITEMS} ORDER BY i.due_date NULLS LAST, i.created_at`);
  res.json({ items: rows });
}));
async function checkItemRefs(b) {
  await exists('drops', b.dropId, 'drop'); await exists('users', b.ownerId, 'teammate');
  await exists('production_runs', b.runId, 'production run'); await exists('suppliers', b.supplierId, 'supplier');
}
r.post('/launch-items', requireRole('EDITOR'), ah(async (req, res) => {
  const b = parse(itemBody, req.body);
  await checkItemRefs(b);
  const id = newId();
  await q(`INSERT INTO launch_items (id, drop_id, title, kind, status, owner_id, due_date, waiting_on, run_id, supplier_id, notes, done_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $5 = 'Done' THEN now() END)`,
    [id, b.dropId, b.title, b.kind || 'Product', b.status || 'Not started', b.ownerId ?? null, b.dueDate ?? null, b.waitingOn || '', b.runId ?? null, b.supplierId ?? null, b.notes || '']);
  await audit(req.user.id, 'create', 'launch_item', id, `Launch item “${b.title}”`);
  const dropName = (await one('SELECT name FROM drops WHERE id = $1', [b.dropId]))?.name || 'Launch';
  await tellOwner(req.user, b.ownerId, b.title, b.dueDate, `Launch item for ${dropName}`, `/launch?drop=${b.dropId}`, 'launch_item', id);
  res.status(201).json({ item: await one(`${SELECT_ITEMS} WHERE i.id = $1`, [id]) });
}));
r.patch('/launch-items/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const prev = await one('SELECT * FROM launch_items WHERE id = $1', [req.params.id]);
  if (!prev) throw new HttpError(404, 'Item not found.');
  const b = parse(itemBody.partial(), req.body);
  const n = { ...prev, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  await checkItemRefs(n);
  await q(`UPDATE launch_items SET drop_id=$2, title=$3, kind=$4, status=$5, owner_id=$6, due_date=$7, waiting_on=$8, run_id=$9, supplier_id=$10, notes=$11,
             done_at = CASE WHEN $5 = 'Done' THEN COALESCE(done_at, now()) ELSE NULL END, updated_at=now() WHERE id=$1`,
    [prev.id, n.dropId, n.title, n.kind, n.status, n.ownerId, n.dueDate, n.waitingOn, n.runId, n.supplierId, n.notes]);
  if (b.ownerId !== undefined && b.ownerId && b.ownerId !== prev.ownerId) {
    const dropName = (await one('SELECT name FROM drops WHERE id = $1', [n.dropId]))?.name || 'Launch';
    await tellOwner(req.user, b.ownerId, n.title, n.dueDate, `Launch item for ${dropName}`, `/launch?drop=${n.dropId}`, 'launch_item', prev.id);
  }
  if (b.status && b.status !== prev.status) {
    await audit(req.user.id, 'update', 'launch_item', prev.id, `“${n.title}”: ${prev.status} → ${n.status}`);
    if (['Done', 'Blocked'].includes(n.status)) await logUpdate(req.user.id, `${n.title}: ${n.status === 'Done' ? 'done' : `blocked${n.waitingOn ? ` (waiting on ${n.waitingOn})` : ''}`}`, { dropId: n.dropId, runId: n.runId, supplierId: n.supplierId });
  }
  res.json({ item: await one(`${SELECT_ITEMS} WHERE i.id = $1`, [prev.id]) });
}));
r.delete('/launch-items/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const i = await one('DELETE FROM launch_items WHERE id = $1 RETURNING title', [req.params.id]);
  if (!i) throw new HttpError(404, 'Item not found.');
  await audit(req.user.id, 'delete', 'launch_item', req.params.id, `Removed launch item “${i.title}”`);
  res.json({ ok: true });
}));

// ---------- marketing steps ----------
const stepBody = z.object({
  dropId: optId,
  title: z.string().trim().min(1, 'Say what the step is.').max(200),
  purpose: z.enum(PURPOSES).optional(),
  why: z.string().max(1000).optional(),
  channel: z.enum(CHANNELS).optional(),
  format: z.enum(FORMATS).optional(),
  status: z.enum(STEP_STATUSES).optional(),
  ownerId: optId,
  dueDate: optDate,
  spendCents: z.number().int().min(0).max(1e10).optional(),
  reach: z.number().int().min(0).max(1e10).nullable().optional(),
  clicks: z.number().int().min(0).max(1e10).nullable().optional(),
  orders: z.number().int().min(0).max(1e8).nullable().optional(),
  revenueCents: z.number().int().min(0).max(1e11).nullable().optional(),
  link: z.string().trim().max(500).refine((v) => !v || /^https?:\/\//i.test(v), 'Links should start with https://').optional(),
  notes: z.string().max(4000).optional(),
  productId: optId,
});
const SELECT_STEPS = `SELECT m.*, u.name AS owner_name, d.name AS drop_name, d.launch_date, dp.name AS product_name
  FROM marketing_steps m LEFT JOIN drops d ON d.id = m.drop_id LEFT JOIN users u ON u.id = m.owner_id LEFT JOIN drop_products dp ON dp.id = m.product_id`;
r.get('/marketing', ah(async (req, res) => {
  const rows = req.query.drop ? await q(`${SELECT_STEPS} WHERE m.drop_id = $1 ORDER BY m.due_date NULLS LAST, m.created_at`, [req.query.drop])
    : await q(`${SELECT_STEPS} ORDER BY m.due_date NULLS LAST, m.created_at`);
  res.json({ steps: rows });
}));
const STEP_COLS = ['drop_id', 'title', 'purpose', 'why', 'channel', 'format', 'status', 'owner_id', 'due_date', 'spend_cents', 'reach', 'clicks', 'orders', 'revenue_cents', 'link', 'notes', 'product_id'];
const stepVals = (n) => [n.dropId ?? null, n.title, n.purpose || 'Awareness', n.why || '', n.channel || 'Instagram', n.format || 'Post', n.status || 'Planned', n.ownerId ?? null,
  n.dueDate ?? null, n.spendCents ?? 0, n.reach ?? null, n.clicks ?? null, n.orders ?? null, n.revenueCents ?? null, n.link || '', n.notes || '', n.productId ?? null];
r.post('/marketing', requireRole('EDITOR'), ah(async (req, res) => {
  const b = parse(stepBody, req.body);
  await exists('drops', b.dropId, 'drop'); await exists('users', b.ownerId, 'teammate');
  const id = newId();
  await q(`INSERT INTO marketing_steps (id, ${STEP_COLS.join(', ')}) VALUES ($1, ${STEP_COLS.map((_, k) => `$${k + 2}`).join(', ')})`, [id, ...stepVals(b)]);
  await audit(req.user.id, 'create', 'marketing', id, `Marketing step “${b.title}”`);
  await tellOwner(req.user, b.ownerId, b.title, b.dueDate, `Marketing · ${b.channel || 'Instagram'}`, '/marketing', 'marketing', id);
  res.status(201).json({ step: await one(`${SELECT_STEPS} WHERE m.id = $1`, [id]) });
}));
r.patch('/marketing/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const prev = await one('SELECT * FROM marketing_steps WHERE id = $1', [req.params.id]);
  if (!prev) throw new HttpError(404, 'Step not found.');
  const b = parse(stepBody.partial(), req.body);
  const n = { ...prev, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  await exists('drops', n.dropId, 'drop'); await exists('users', n.ownerId, 'teammate');
  await q(`UPDATE marketing_steps SET ${STEP_COLS.map((c, k) => `${c}=$${k + 2}`).join(', ')}, updated_at=now() WHERE id=$1`, [prev.id, ...stepVals(n)]);
  if (b.ownerId !== undefined && b.ownerId && b.ownerId !== prev.ownerId) await tellOwner(req.user, b.ownerId, n.title, n.dueDate, `Marketing · ${n.channel}`, '/marketing', 'marketing', prev.id);
  if (b.status && b.status !== prev.status) await audit(req.user.id, 'update', 'marketing', prev.id, `“${n.title}”: ${prev.status} → ${n.status}`);
  res.json({ step: await one(`${SELECT_STEPS} WHERE m.id = $1`, [prev.id]) });
}));
r.delete('/marketing/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const m = await one('DELETE FROM marketing_steps WHERE id = $1 RETURNING title', [req.params.id]);
  if (!m) throw new HttpError(404, 'Step not found.');
  await audit(req.user.id, 'delete', 'marketing', req.params.id, `Removed marketing step “${m.title}”`);
  res.json({ ok: true });
}));

// ---------- updates feed ----------
export async function logUpdate(userId, summary, { source = 'system', detail = '', supplierId = null, runId = null, dropId = null, actionNeeded = '', on = today() } = {}) {
  const id = newId();
  await q(`INSERT INTO updates (id, source, summary, detail, supplier_id, run_id, drop_id, action_needed, happened_on, created_by_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, source, summary.slice(0, 500), detail.slice(0, 4000), supplierId, runId, dropId, actionNeeded.slice(0, 500), on, userId || null]);
  return id;
}
const SELECT_UPDATES = `SELECT up.*, s.name AS supplier_name, pr.name AS run_name, d.name AS drop_name, u.name AS created_by_name
  FROM updates up LEFT JOIN suppliers s ON s.id = up.supplier_id LEFT JOIN production_runs pr ON pr.id = up.run_id
  LEFT JOIN drops d ON d.id = up.drop_id LEFT JOIN users u ON u.id = up.created_by_id`;
r.get('/updates', ah(async (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  res.json({ updates: await q(`${SELECT_UPDATES} ORDER BY up.happened_on DESC, up.created_at DESC LIMIT $1`, [limit]) });
}));
const updateBody = z.object({
  summary: z.string().trim().min(1).max(500),
  detail: z.string().max(4000).optional(),
  source: z.enum(['manual', 'supplier-chat']).optional(),
  supplierId: optId, runId: optId, dropId: optId,
  supplierName: z.string().trim().max(160).optional(),   // lets a check-in match a supplier by name
  actionNeeded: z.string().max(500).optional(),
  happenedOn: z.string().regex(DATE_RE).optional(),
});
r.post('/updates', requireRole('EDITOR'), ah(async (req, res) => {
  const b = parse(updateBody, req.body);
  let supplierId = b.supplierId ?? null;
  if (!supplierId && b.supplierName) supplierId = (await one('SELECT id FROM suppliers WHERE lower(name) = lower($1) OR lower(contact) = lower($1) LIMIT 1', [b.supplierName]))?.id ?? null;
  await exists('suppliers', supplierId, 'supplier'); await exists('production_runs', b.runId, 'production run'); await exists('drops', b.dropId, 'drop');
  const id = await logUpdate(req.user.id, b.summary, { source: b.source || 'manual', detail: b.detail || '', supplierId, runId: b.runId ?? null, dropId: b.dropId ?? null, actionNeeded: b.actionNeeded || '', on: b.happenedOn || today() });
  res.status(201).json({ update: await one(`${SELECT_UPDATES} WHERE up.id = $1`, [id]) });
}));
r.patch('/updates/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const { resolved } = parse(z.object({ resolved: z.boolean() }), req.body);
  const u = await one('UPDATE updates SET resolved = $2 WHERE id = $1 RETURNING id', [req.params.id, resolved]);
  if (!u) throw new HttpError(404, 'Update not found.');
  res.json({ ok: true });
}));
r.delete('/updates/:id', requireRole('EDITOR'), ah(async (req, res) => {
  const u = await one('DELETE FROM updates WHERE id = $1 RETURNING id', [req.params.id]);
  if (!u) throw new HttpError(404, 'Update not found.');
  res.json({ ok: true });
}));

// ---------- this week + digest ----------
r.get('/week', ah(async (_req, res) => res.json({ ...(await weekSummary()), emailConfigured: emailConfigured() })));
r.get('/digest/preview', ah(async (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  res.set('Content-Type', 'text/html; charset=utf-8').send(digestHtml(await weekSummary(), process.env.APP_URL || base));
}));
r.post('/digest/send', requireRole('OWNER'), ah(async (req, res) => {
  const { toMe } = parse(z.object({ toMe: z.boolean().default(false) }), req.body || {});
  try { res.json(await sendDigest(toMe ? { to: [req.user.email] } : {})); }
  catch (e) { throw new HttpError(400, e.message); }
}));

export default r;
