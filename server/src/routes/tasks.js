import { Router } from 'express';
import { z } from 'zod';
import { q, one, newId } from '../db.js';
import { ah, parse, HttpError, audit, today, DATE_RE } from '../util.js';
import { notify, vapidKeys, testPush } from '../notify.js';
import { emailConfigured } from '../digest.js';

export const TASK_CATEGORIES = ['Product development', 'Marketing & content', 'Operations', 'Finance', 'Suppliers', 'Other'];
export const TASK_STATUSES = ['To do', 'In progress', 'Waiting', 'Done'];
export const PRIORITIES = ['Low', 'Normal', 'High'];

const r = Router();
const optDate = z.string().regex(DATE_RE).nullable().optional();
const optId = z.string().nullable().optional();
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const canEdit = (u) => u.role === 'OWNER' || u.role === 'EDITOR';

const SELECT_TASKS = `SELECT t.*, a.name AS assignee_name, c.name AS created_by_name, d.name AS drop_name, pr.name AS run_name, s.name AS supplier_name,
    (SELECT count(*)::int FROM task_comments k WHERE k.task_id = t.id) AS comment_count
  FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN users c ON c.id = t.created_by_id
  LEFT JOIN drops d ON d.id = t.drop_id LEFT JOIN production_runs pr ON pr.id = t.run_id LEFT JOIN suppliers s ON s.id = t.supplier_id`;

const taskBody = z.object({
  title: z.string().trim().min(1, 'Say what needs doing.').max(200),
  description: z.string().max(4000).optional(),
  category: z.enum(TASK_CATEGORIES).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  assigneeId: optId,
  dueDate: optDate,
  focus: z.boolean().optional(),
  dropId: optId, runId: optId, supplierId: optId,
});

async function exists(table, id, label) {
  if (id && !(await one(`SELECT id FROM ${table} WHERE id = $1`, [id]))) throw new HttpError(400, `That ${label} no longer exists.`);
}
async function checkRefs(b) {
  await exists('users', b.assigneeId, 'teammate'); await exists('drops', b.dropId, 'drop');
  await exists('production_runs', b.runId, 'production run'); await exists('suppliers', b.supplierId, 'supplier');
}

// Everything open, plus what was finished in the last 60 days.
r.get('/tasks', ah(async (_req, res) => {
  const tasks = await q(`${SELECT_TASKS} WHERE t.status <> 'Done' OR t.done_at > now() - interval '60 days'
    ORDER BY (t.status = 'Done'), t.due_date NULLS LAST, CASE t.priority WHEN 'High' THEN 0 WHEN 'Normal' THEN 1 ELSE 2 END, t.created_at`);
  res.json({ tasks, categories: TASK_CATEGORIES, statuses: TASK_STATUSES, priorities: PRIORITIES, today: today() });
}));

// My open work from tasks, launch items and marketing steps, for the dashboard.
r.get('/tasks/mine', ah(async (req, res) => {
  const uid = req.user.id;
  const tasks = await q(`${SELECT_TASKS} WHERE t.assignee_id = $1 AND t.status <> 'Done' ORDER BY t.due_date NULLS LAST, t.created_at`, [uid]);
  const items = await q(`SELECT i.id, i.title, i.status, i.due_date, d.name AS drop_name FROM launch_items i JOIN drops d ON d.id = i.drop_id
    WHERE i.owner_id = $1 AND i.status <> 'Done' AND d.status IN ('Planning','In progress') ORDER BY i.due_date NULLS LAST`, [uid]);
  const steps = await q(`SELECT m.id, m.title, m.status, m.due_date, m.channel, d.name AS drop_name FROM marketing_steps m LEFT JOIN drops d ON d.id = m.drop_id
    WHERE m.owner_id = $1 AND m.status NOT IN ('Live','Done','Cancelled') ORDER BY m.due_date NULLS LAST`, [uid]);
  res.json({ tasks, items, steps, today: today() });
}));

r.get('/tasks/:id', ah(async (req, res) => {
  const task = await one(`${SELECT_TASKS} WHERE t.id = $1`, [req.params.id]);
  if (!task) throw new HttpError(404, 'Task not found.');
  const comments = await q(`SELECT k.*, u.name AS author_name FROM task_comments k LEFT JOIN users u ON u.id = k.author_id WHERE k.task_id = $1 ORDER BY k.created_at`, [task.id]);
  res.json({ task, comments });
}));

const taskLink = (id) => `/tasks?task=${id}`;
const dueText = (d) => (d ? ` · due ${fmtDay(d)}` : '');

r.post('/tasks', ah(async (req, res) => {
  if (!canEdit(req.user)) throw new HttpError(403, 'You don’t have permission to do that.');
  const b = parse(taskBody, req.body);
  await checkRefs(b);
  const id = newId();
  const t = today();
  await q(`INSERT INTO tasks (id, title, description, category, status, priority, assignee_id, created_by_id, due_date, focus_date, drop_id, run_id, supplier_id, done_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, CASE WHEN $5 = 'Done' THEN now() END)`,
  [id, b.title, b.description || '', b.category || 'Operations', b.status || 'To do', b.priority || 'Normal', b.assigneeId ?? null, req.user.id,
    b.dueDate ?? null, b.focus ? t : null, b.dropId ?? null, b.runId ?? null, b.supplierId ?? null]);
  await audit(req.user.id, 'create', 'task', id, `Task “${b.title}”`);
  if (b.assigneeId) {
    await notify([b.assigneeId], { kind: 'assigned', title: `${req.user.name} assigned you: ${b.title}`,
      body: [b.priority === 'High' ? 'High priority' : '', b.dueDate ? `Due ${fmtDay(b.dueDate)}` : '', b.description || ''].filter(Boolean).join('\n'),
      link: taskLink(id), actorId: req.user.id, entity: 'task', entityId: id });
  }
  res.status(201).json({ task: await one(`${SELECT_TASKS} WHERE t.id = $1`, [id]) });
}));

r.patch('/tasks/:id', ah(async (req, res) => {
  const prev = await one('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
  if (!prev) throw new HttpError(404, 'Task not found.');
  const b = parse(taskBody.partial(), req.body);
  // Whoever a task is assigned to can move it along and pin it, even without edit rights.
  if (!canEdit(req.user)) {
    const allowed = ['status', 'focus'];
    if (prev.assigneeId !== req.user.id || Object.keys(b).some((k) => !allowed.includes(k))) throw new HttpError(403, 'You can only update tasks assigned to you.');
  }
  const n = { ...prev, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  await checkRefs(n);
  const focusDate = b.focus === undefined ? prev.focusDate : b.focus ? today() : null;
  await q(`UPDATE tasks SET title=$2, description=$3, category=$4, status=$5, priority=$6, assignee_id=$7, due_date=$8, focus_date=$9,
      drop_id=$10, run_id=$11, supplier_id=$12, done_at = CASE WHEN $5 = 'Done' THEN COALESCE(done_at, now()) ELSE NULL END, updated_at=now() WHERE id=$1`,
  [prev.id, n.title, n.description, n.category, n.status, n.priority, n.assigneeId, n.dueDate, focusDate, n.dropId, n.runId, n.supplierId]);

  const actor = req.user;
  if (b.assigneeId !== undefined && b.assigneeId !== prev.assigneeId && b.assigneeId) {
    await notify([b.assigneeId], { kind: 'assigned', title: `${actor.name} assigned you: ${n.title}`, body: `${n.priority === 'High' ? 'High priority' : ''}${dueText(n.dueDate)}`.replace(/^ · /, ''),
      link: taskLink(prev.id), actorId: actor.id, entity: 'task', entityId: prev.id });
  }
  if (b.status && b.status !== prev.status) {
    await audit(actor.id, 'update', 'task', prev.id, `“${n.title}”: ${prev.status} → ${n.status}`);
    if (n.status === 'Done') {
      await notify([prev.createdById], { kind: 'done', title: `${actor.name} finished: ${n.title}`, link: taskLink(prev.id), actorId: actor.id, entity: 'task', entityId: prev.id });
    } else if (n.status === 'Waiting') {
      await notify([prev.createdById], { kind: 'status', title: `${n.title} is waiting`, body: `${actor.name} marked it as waiting.`, link: taskLink(prev.id), actorId: actor.id, entity: 'task', entityId: prev.id });
    }
  }
  if (b.dueDate !== undefined && b.dueDate !== prev.dueDate && n.assigneeId && b.assigneeId === undefined) {
    await notify([n.assigneeId], { kind: 'status', title: `New due date: ${n.title}`, body: n.dueDate ? `Now due ${fmtDay(n.dueDate)}.` : 'The due date was removed.',
      link: taskLink(prev.id), actorId: actor.id, entity: 'task', entityId: prev.id });
  }
  res.json({ task: await one(`${SELECT_TASKS} WHERE t.id = $1`, [prev.id]) });
}));

r.delete('/tasks/:id', ah(async (req, res) => {
  if (!canEdit(req.user)) throw new HttpError(403, 'You don’t have permission to do that.');
  const t = await one('DELETE FROM tasks WHERE id = $1 RETURNING title', [req.params.id]);
  if (!t) throw new HttpError(404, 'Task not found.');
  await audit(req.user.id, 'delete', 'task', req.params.id, `Deleted task “${t.title}”`);
  res.json({ ok: true });
}));

// Find "@Name" mentions by first name or full name.
export async function mentionedUsers(text) {
  const tags = [...text.matchAll(/@([\p{L}][\p{L}'-]*(?:\s[\p{L}][\p{L}'-]*)?)/gu)].map((m) => m[1].toLowerCase());
  if (!tags.length) return [];
  const users = await q('SELECT id, name FROM users WHERE active');
  return users.filter((u) => {
    const full = u.name.toLowerCase(); const first = full.split(/\s+/)[0];
    return tags.some((t) => t === full || t === first || t.split(/\s+/)[0] === first);
  }).map((u) => u.id);
}

r.post('/tasks/:id/comments', ah(async (req, res) => {
  const task = await one('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
  if (!task) throw new HttpError(404, 'Task not found.');
  const { body } = parse(z.object({ body: z.string().trim().min(1, 'Write something first.').max(4000) }), req.body);
  const id = newId();
  await q('INSERT INTO task_comments (id, task_id, author_id, body) VALUES ($1,$2,$3,$4)', [id, task.id, req.user.id, body]);
  await q('UPDATE tasks SET updated_at = now() WHERE id = $1', [task.id]);
  const mentioned = await mentionedUsers(body);
  const snippet = body.length > 280 ? `${body.slice(0, 277)}…` : body;
  await notify(mentioned, { kind: 'mention', title: `${req.user.name} mentioned you on: ${task.title}`, body: snippet, link: taskLink(task.id), actorId: req.user.id, entity: 'task', entityId: task.id });
  // Everyone else involved hears about the comment, without a second alert for the mentioned.
  const earlier = await q('SELECT DISTINCT author_id FROM task_comments WHERE task_id = $1', [task.id]);
  const involved = [task.assigneeId, task.createdById, ...earlier.map((e) => e.authorId)].filter((x) => x && !mentioned.includes(x));
  await notify(involved, { kind: 'comment', title: `${req.user.name} commented on: ${task.title}`, body: snippet, link: taskLink(task.id), actorId: req.user.id, entity: 'task', entityId: task.id });
  res.status(201).json({ comment: await one('SELECT k.*, u.name AS author_name FROM task_comments k LEFT JOIN users u ON u.id = k.author_id WHERE k.id = $1', [id]) });
}));

r.delete('/task-comments/:id', ah(async (req, res) => {
  const c = await one('SELECT * FROM task_comments WHERE id = $1', [req.params.id]);
  if (!c) throw new HttpError(404, 'Comment not found.');
  if (c.authorId !== req.user.id && req.user.role !== 'OWNER') throw new HttpError(403, 'You can only delete your own comments.');
  await q('DELETE FROM task_comments WHERE id = $1', [c.id]);
  res.json({ ok: true });
}));

// ---------- notifications ----------
r.get('/notifications', ah(async (req, res) => {
  const items = await q(`SELECT n.*, a.name AS actor_name FROM notifications n LEFT JOIN users a ON a.id = n.actor_id
    WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 60`, [req.user.id]);
  const { unread } = await one('SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  const devices = await one('SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1', [req.user.id]);
  res.json({ items, unread, prefs: { notifyEmail: req.user.notifyEmail, notifyPush: req.user.notifyPush, notifyDaily: req.user.notifyDaily, pushDevices: devices.n, emailReady: emailConfigured() } });
}));
r.get('/notifications/unread', ah(async (req, res) => {
  const { unread } = await one('SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ unread });
}));
r.post('/notifications/read', ah(async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.string()).max(200).optional() }), req.body);
  if (ids?.length) await q('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = ANY($2) AND read_at IS NULL', [req.user.id, ids]);
  else await q('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
}));
r.put('/notifications/prefs', ah(async (req, res) => {
  const b = parse(z.object({ notifyEmail: z.boolean().optional(), notifyPush: z.boolean().optional(), notifyDaily: z.boolean().optional() }), req.body);
  const u = req.user;
  await q('UPDATE users SET notify_email=$2, notify_push=$3, notify_daily=$4 WHERE id=$1',
    [u.id, b.notifyEmail ?? u.notifyEmail, b.notifyPush ?? u.notifyPush, b.notifyDaily ?? u.notifyDaily]);
  res.json({ ok: true });
}));

// ---------- push devices ----------
r.get('/push/key', ah(async (_req, res) => res.json({ publicKey: (await vapidKeys()).publicKey })));
r.post('/push/subscribe', ah(async (req, res) => {
  const b = parse(z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), device: z.string().max(120).optional() }), req.body);
  await q(`INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, device) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, device = EXCLUDED.device`,
  [newId(), req.user.id, b.endpoint, b.keys.p256dh, b.keys.auth, b.device || '']);
  await q('UPDATE users SET notify_push = true WHERE id = $1', [req.user.id]);
  res.json({ ok: true });
}));
r.post('/push/unsubscribe', ah(async (req, res) => {
  const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
  await q('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpoint, req.user.id]);
  res.json({ ok: true });
}));
r.post('/push/test', ah(async (req, res) => {
  const { devices, sent } = await testPush(req.user.id);
  if (!devices) throw new HttpError(400, 'No device is set up for push yet. Turn on phone alerts first.');
  if (!sent) throw new HttpError(502, 'Couldn’t reach your device. Turn alerts off and on again on that device.');
  res.json({ sent, devices });
}));

export default r;
