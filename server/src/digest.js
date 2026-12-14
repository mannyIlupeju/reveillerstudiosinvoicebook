// "This week" summary for the dashboard, and the Monday email digest built from it.
import { q, one } from './db.js';
import { today, money } from './util.js';
import { fetchOrders } from './orders.js';

const TZ = process.env.BUSINESS_TZ || 'America/Toronto';
const addDays = (d, n) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
export function mondayOf(d) {
  const wd = new Date(`${d}T12:00:00Z`).getUTCDay(); // 0 Sun
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}

export async function weekSummary() {
  const t = today();
  const start = mondayOf(t);
  const end = addDays(start, 6);
  const horizon = addDays(t, 7);
  const drops = await q(`SELECT d.id, d.name, d.launch_date, d.status,
      (SELECT count(*)::int FROM launch_items i WHERE i.drop_id = d.id) AS item_count,
      (SELECT count(*)::int FROM launch_items i WHERE i.drop_id = d.id AND i.status = 'Done') AS items_done,
      (SELECT count(*)::int FROM launch_items i WHERE i.drop_id = d.id AND i.status <> 'Done' AND i.due_date < $1) AS items_late
    FROM drops d WHERE d.status IN ('Planning','In progress') ORDER BY d.launch_date NULLS LAST`, [t]);
  const items = await q(`SELECT i.id, i.title, i.kind, i.status, i.due_date, i.waiting_on, d.name AS drop_name, u.name AS owner_name, s.name AS supplier_name, pr.name AS run_name
    FROM launch_items i JOIN drops d ON d.id = i.drop_id LEFT JOIN users u ON u.id = i.owner_id
    LEFT JOIN suppliers s ON s.id = i.supplier_id LEFT JOIN production_runs pr ON pr.id = i.run_id
    WHERE i.status <> 'Done' AND d.status IN ('Planning','In progress') AND (i.due_date <= $1 OR i.status IN ('Waiting','Blocked'))
    ORDER BY i.due_date NULLS LAST`, [horizon]);
  const steps = await q(`SELECT m.id, m.title, m.purpose, m.channel, m.format, m.status, m.due_date, d.name AS drop_name, u.name AS owner_name
    FROM marketing_steps m LEFT JOIN drops d ON d.id = m.drop_id LEFT JOIN users u ON u.id = m.owner_id
    WHERE m.status NOT IN ('Live','Done','Cancelled') AND m.due_date IS NOT NULL AND m.due_date <= $1 ORDER BY m.due_date`, [horizon]);
  const updates = await q(`SELECT up.id, up.summary, up.source, up.action_needed, up.resolved, up.happened_on, s.name AS supplier_name, pr.name AS run_name, d.name AS drop_name
    FROM updates up LEFT JOIN suppliers s ON s.id = up.supplier_id LEFT JOIN production_runs pr ON pr.id = up.run_id LEFT JOIN drops d ON d.id = up.drop_id
    WHERE up.happened_on >= $1 OR (up.action_needed <> '' AND NOT up.resolved)
    ORDER BY up.happened_on DESC, up.created_at DESC LIMIT 40`, [addDays(t, -7)]);
  let orders = null;
  try { const o = await fetchOrders('open'); if (o.configured) orders = { count: o.orders.length, late: o.orders.filter((x) => Date.now() - Date.parse(x.createdAt) > 3 * 864e5).length }; } catch { /* optional */ }
  const tag = (x) => ({ ...x, late: !!x.dueDate && x.dueDate < t, dueIn: x.dueDate ? dayDiff(t, x.dueDate) : null });
  return {
    today: t, weekStart: start, weekEnd: end,
    drops: drops.map((d) => ({ ...d, daysToLaunch: d.launchDate ? dayDiff(t, d.launchDate) : null })),
    items: items.map(tag), steps: steps.map(tag),
    updates, actions: updates.filter((u) => u.actionNeeded && !u.resolved), orders,
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');

export function digestHtml(s, appUrl = process.env.APP_URL || '') {
  const link = (path, text) => (appUrl ? `<a href="${esc(appUrl + path)}" style="color:#121212">${esc(text)}</a>` : esc(text));
  const row = (left, right, late) => `<tr><td style="padding:6px 0;border-top:1px solid #e6e6e6">${left}</td><td style="padding:6px 0;border-top:1px solid #e6e6e6;text-align:right;white-space:nowrap;color:${late ? '#B3261E' : '#63636B'}">${right}</td></tr>`;
  const section = (title, rows, empty) => `<h3 style="font:600 13px Arial;letter-spacing:.08em;text-transform:uppercase;margin:26px 0 6px">${title}</h3>${rows.length ? `<table style="width:100%;border-collapse:collapse;font:14px Arial">${rows.join('')}</table>` : `<p style="font:14px Arial;color:#63636B;margin:4px 0">${empty}</p>`}`;
  const due = (x) => (x.late ? `overdue (${fmtDay(x.dueDate)})` : x.dueDate ? fmtDay(x.dueDate) : '');
  const who = (x) => (x.ownerName ? ` · ${esc(x.ownerName)}` : '');
  return `<!doctype html><html><body style="margin:0;background:#f3f3f3"><div style="max-width:620px;margin:0 auto;background:#fff;padding:28px 28px 36px">
  <div style="font:700 20px Georgia,serif;letter-spacing:.02em">REVEILLERSTUDIOS</div>
  <div style="font:12px Arial;letter-spacing:.3em;color:#63636B;margin-top:4px">CRM · WEEK OF ${esc(fmtDay(s.weekStart).toUpperCase())}</div>
  <div style="height:3px;width:40px;background:#EB7816;margin:16px 0 4px"></div>
  ${s.drops.length ? section('Drops', s.drops.map((d) => row(`<b>${esc(d.name)}</b> · ${d.itemsDone}/${d.itemCount} items done${d.itemsLate ? ` · <span style="color:#B3261E">${d.itemsLate} late</span>` : ''}`,
    d.daysToLaunch == null ? 'date not set' : d.daysToLaunch >= 0 ? `${d.daysToLaunch} days to launch` : 'launch date passed', d.daysToLaunch != null && d.daysToLaunch < 0)), '') : ''}
  ${section('Needs action', s.actions.map((u) => row(`${esc(u.actionNeeded)}${u.supplierName ? ` <span style="color:#63636B">(${esc(u.supplierName)})</span>` : ''}`, fmtDay(u.happenedOn))), 'Nothing flagged.')}
  ${section('Launch items due', s.items.filter((i) => i.status !== 'Waiting' && i.status !== 'Blocked').map((i) => row(`${esc(i.title)} <span style="color:#63636B">· ${esc(i.dropName)}${who(i)}</span>`, due(i), i.late)), 'Nothing due in the next 7 days.')}
  ${section('Waiting or blocked', s.items.filter((i) => i.status === 'Waiting' || i.status === 'Blocked').map((i) => row(`${esc(i.title)} <span style="color:#63636B">· ${i.status.toLowerCase()}${i.waitingOn ? ` on ${esc(i.waitingOn)}` : ''}</span>`, due(i), i.late)), 'Nothing is stuck.')}
  ${section('Marketing going out', s.steps.map((m) => row(`${esc(m.title)} <span style="color:#63636B">· ${esc(m.channel)} · ${esc(m.purpose)}${who(m)}</span>`, due(m), m.late)), 'Nothing scheduled in the next 7 days.')}
  ${section('Supplier and production updates', s.updates.filter((u) => !u.actionNeeded || u.resolved).slice(0, 12).map((u) => row(`${esc(u.summary)}${u.supplierName ? ` <span style="color:#63636B">(${esc(u.supplierName)})</span>` : ''}`, fmtDay(u.happenedOn))), 'No updates this week.')}
  ${s.orders ? section('Shop', [row(`${s.orders.count} Shopify order${s.orders.count === 1 ? '' : 's'} waiting to be fulfilled${s.orders.late ? ` · ${s.orders.late} over 3 days old` : ''}`, '', s.orders.late > 0)], '') : ''}
  <p style="font:13px Arial;color:#63636B;margin-top:30px">${link('/', 'Open the CRM')} for details.</p>
  </div></body></html>`;
}

export function emailConfigured() { return !!(process.env.RESEND_API_KEY && process.env.DIGEST_FROM); }

export async function sendDigest({ to } = {}) {
  if (!emailConfigured()) throw new Error('Email isn’t set up yet. Add RESEND_API_KEY and DIGEST_FROM on the server.');
  const s = await weekSummary();
  const recipients = to?.length ? to : (await q(`SELECT email FROM users WHERE active ORDER BY created_at`)).map((u) => u.email);
  if (!recipients.length) throw new Error('No one to send it to.');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.DIGEST_FROM, to: recipients, subject: `This week at Reveillerstudios · ${fmtDay(s.weekStart)}`, html: digestHtml(s) }),
  });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    throw new Error(`The email service refused it (${r.status}). ${body.slice(0, 200)}`);
  }
  return { recipients: recipients.length, week: s.weekStart };
}

/** Monday from 8am (business time zone), once per week. */
export async function maybeSendWeeklyDigest() {
  if (!emailConfigured() || process.env.DIGEST_DISABLED === '1') return false;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  if (parts.weekday !== 'Mon' || Number(parts.hour) < 8) return false;
  const week = mondayOf(today());
  if (await one('SELECT week FROM digest_log WHERE week = $1', [week])) return false;
  const res = await sendDigest();
  await q('INSERT INTO digest_log (week, recipients) VALUES ($1,$2) ON CONFLICT (week) DO NOTHING', [week, res.recipients]);
  console.log(`weekly digest sent to ${res.recipients}`);
  return true;
}
