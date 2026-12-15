// Morning reminders (from 8am Toronto): due tomorrow, due today, and overdue, for tasks,
// launch items and marketing steps, plus the optional "my tasks" morning email.
import { q, one } from './db.js';
import { today } from './util.js';
import { notify, sendEmail, emailShell } from './notify.js';
import { emailConfigured } from './digest.js';

const TZ = process.env.BUSINESS_TZ || 'America/Toronto';
const addDays = (d, n) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function localHour() {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
}

/** Everyone's open, dated work in one list. */
async function openWork(horizon) {
  return q(`
    SELECT 'task' AS entity, t.id, t.title, t.due_date, t.assignee_id AS owner_id, '/tasks?task=' || t.id AS link, t.category AS context
      FROM tasks t WHERE t.status <> 'Done' AND t.assignee_id IS NOT NULL AND t.due_date IS NOT NULL AND t.due_date <= $1
    UNION ALL
    SELECT 'launch_item', i.id, i.title, i.due_date, i.owner_id, '/launch?drop=' || i.drop_id, d.name
      FROM launch_items i JOIN drops d ON d.id = i.drop_id
      WHERE i.status <> 'Done' AND d.status IN ('Planning','In progress') AND i.owner_id IS NOT NULL AND i.due_date IS NOT NULL AND i.due_date <= $1
    UNION ALL
    SELECT 'marketing', m.id, m.title, m.due_date, m.owner_id, '/marketing', m.channel
      FROM marketing_steps m WHERE m.status NOT IN ('Live','Done','Cancelled') AND m.owner_id IS NOT NULL AND m.due_date IS NOT NULL AND m.due_date <= $1
    ORDER BY due_date`, [horizon]);
}

export async function sendReminders({ force = false } = {}) {
  if (!force && localHour() < 8) return 0;
  const t = today();
  const work = await openWork(addDays(t, 1));
  let n = 0;
  for (const w of work) {
    let kind; let title;
    if (w.dueDate === addDays(t, 1)) { kind = 'due'; title = `Due tomorrow: ${w.title}`; }
    else if (w.dueDate === t) { kind = 'due'; title = `Due today: ${w.title}`; }
    else { kind = 'overdue'; title = `Overdue since ${fmtDay(w.dueDate)}: ${w.title}`; }
    // Overdue nudges repeat at most once a week; due reminders once per due date.
    const bucket = kind === 'overdue' ? `w${Math.floor((Date.parse(`${t}T12:00:00Z`) - Date.parse(`${w.dueDate}T12:00:00Z`)) / (7 * 864e5))}` : `${w.dueDate}:${w.dueDate === t ? 'today' : 'tomorrow'}`;
    const sent = await notify([w.ownerId], { kind, title, body: w.context || '', link: w.link, entity: w.entity, entityId: w.id, dedupeKey: `${kind}:${w.entity}:${w.id}:${bucket}` });
    n += sent.length;
  }
  return n;
}

export async function sendDailyEmails({ force = false } = {}) {
  if (!emailConfigured() || (!force && localHour() < 8)) return 0;
  const t = today();
  const users = await q('SELECT id, name, email FROM users WHERE active AND notify_daily');
  if (!users.length) return 0;
  const work = await openWork(addDays(t, 7));
  let sent = 0;
  for (const u of users) {
    const key = `daily:${u.id}`;
    const last = await one('SELECT value FROM settings WHERE key = $1', [key]);
    if (!force && last?.value === t) continue;
    const mine = work.filter((w) => w.ownerId === u.id);
    const undated = await q(`SELECT title FROM tasks WHERE assignee_id = $1 AND status <> 'Done' AND due_date IS NULL AND focus_date = $2`, [u.id, t]);
    if (mine.length || undated.length) {
      const row = (w) => `<tr><td style="padding:7px 0;border-top:1px solid #e6e6e6">${esc(w.title)} <span style="color:#63636B">· ${esc(w.context || '')}</span></td>
        <td style="padding:7px 0;border-top:1px solid #e6e6e6;text-align:right;white-space:nowrap;color:${w.dueDate < t ? '#B3261E' : '#63636B'}">${w.dueDate < t ? 'overdue' : w.dueDate === t ? 'today' : fmtDay(w.dueDate)}</td></tr>`;
      const html = emailShell(`<p style="font-size:16px;margin:0 0 4px"><b>Good morning, ${esc(u.name.split(' ')[0])}.</b></p>
        <p style="margin:0 0 14px;color:#63636B">Here’s what’s on you this week.</p>
        <table style="width:100%;border-collapse:collapse;font:14px Arial">${mine.map(row).join('')}${undated.map((x) => row({ title: x.title, context: 'focus', dueDate: t })).join('')}</table>
        ${process.env.APP_URL ? `<p style="margin-top:20px"><a href="${esc(process.env.APP_URL)}/tasks" style="color:#121212">Open my tasks</a></p>` : ''}`);
      try { await sendEmail(u.email, `Your tasks for ${fmtDay(t)}`, html); sent++; } catch (e) { console.error('daily email', e.message); continue; }
    }
    await q(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(t)]);
  }
  return sent;
}
