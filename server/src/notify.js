// Notifications: every one is stored for the in-app bell, then sent as a phone/desktop
// push and an email to whoever has those turned on.
import webpush from 'web-push';
import { q, one, newId } from './db.js';
import { emailConfigured } from './digest.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Push needs a VAPID key pair. Use env vars if set; otherwise make one once and keep it in settings.
let vapid = null;
export async function vapidKeys() {
  if (vapid) return vapid;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const row = await one(`SELECT value FROM settings WHERE key = 'vapid'`);
    if (row) vapid = row.value;
    else {
      const k = webpush.generateVAPIDKeys();
      await q(`INSERT INTO settings (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify(k)]);
      vapid = (await one(`SELECT value FROM settings WHERE key = 'vapid'`)).value;
    }
  }
  const contact = process.env.DIGEST_FROM?.match(/[\w.+-]+@[\w.-]+/)?.[0] || 'team@reveillerstudios.com';
  webpush.setVapidDetails(`mailto:${contact}`, vapid.publicKey, vapid.privateKey);
  return vapid;
}

async function sendPush(userId, n) {
  const subs = await q('SELECT * FROM push_subscriptions WHERE user_id = $1', [userId]);
  if (!subs.length) return { devices: 0, sent: 0 };
  await vapidKeys();
  const payload = JSON.stringify({ title: n.title, body: n.body, link: n.link, tag: n.dedupeKey || n.id });
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 });
      sent++;
    } catch (e) {
      // 404/410: the phone or browser dropped this subscription, so forget it.
      if (e.statusCode === 404 || e.statusCode === 410) await q('DELETE FROM push_subscriptions WHERE id = $1', [s.id]);
      else console.error('push failed', e.statusCode, e.body || e.message);
    }
  }
  return { devices: subs.length, sent };
}

export async function sendEmail(to, subject, html) {
  if (!emailConfigured()) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.DIGEST_FROM, to: [to], subject, html }),
  });
  if (!r.ok) throw new Error(`email refused (${r.status}) ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return true;
}

export function emailShell(inner) {
  return `<!doctype html><html><body style="margin:0;background:#f3f3f3"><div style="max-width:560px;margin:0 auto;background:#fff;padding:26px 26px 32px;font:14px/1.5 Arial;color:#121212">
  <div style="font:700 18px Georgia,serif;letter-spacing:.02em">REVEILLERSTUDIOS</div>
  <div style="height:3px;width:36px;background:#EB7816;margin:12px 0 18px"></div>
  ${inner}
  <p style="font-size:12px;color:#8a8a8f;margin-top:28px">You get these because notifications are on in your CRM profile.</p>
  </div></body></html>`;
}

const EMAIL_KINDS = new Set(['assigned', 'mention']); // reminders and comments stay in-app and on the phone

/**
 * Notify users. Skips the person who caused it. `dedupeKey` (plus the user id) makes a
 * notification send at most once, which is how daily reminders avoid repeating.
 */
export async function notify(userIds, { kind, title, body = '', link = '/', actorId = null, entity = null, entityId = null, dedupeKey = null }) {
  const ids = [...new Set(userIds.filter(Boolean))].filter((id) => id !== actorId);
  const out = [];
  for (const userId of ids) {
    const u = await one('SELECT id, name, email, active, notify_email, notify_push FROM users WHERE id = $1', [userId]);
    if (!u?.active) continue;
    const id = newId();
    const key = dedupeKey ? `${dedupeKey}:${userId}` : null;
    const row = await one(`INSERT INTO notifications (id, user_id, kind, title, body, link, actor_id, entity, entity_id, dedupe_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
    [id, userId, kind, title.slice(0, 200), body.slice(0, 600), link, actorId, entity, entityId, key]);
    if (!row) continue; // already sent
    const n = { id, title, body, link, dedupeKey: key };
    out.push(n);
    // Deliver in the background so the request that caused it isn't slowed down.
    (async () => {
      if (u.notifyPush) await sendPush(userId, n).catch((e) => console.error('push', e.message));
      if (u.notifyEmail && EMAIL_KINDS.has(kind) && emailConfigured()) {
        const url = (process.env.APP_URL || '') + link;
        await sendEmail(u.email, title, emailShell(`<p style="font-size:16px;margin:0 0 8px"><b>${esc(title)}</b></p>
          ${body ? `<p style="margin:0 0 18px;color:#3a3a3f;white-space:pre-wrap">${esc(body)}</p>` : ''}
          ${process.env.APP_URL ? `<a href="${esc(url)}" style="display:inline-block;background:#121212;color:#fff;text-decoration:none;padding:10px 16px;font-weight:600">Open in the CRM</a>` : ''}`))
          .catch((e) => console.error('email', e.message));
      }
    })();
  }
  return out;
}

export async function testPush(userId) {
  return sendPush(userId, { id: newId(), title: 'Notifications are on', body: 'This is how task alerts will look on this device.', link: '/tasks' });
}
