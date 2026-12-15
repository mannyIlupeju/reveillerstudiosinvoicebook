import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from './api';
import type { Notice, NotifyPrefs } from './types';

type Ctx = { unread: number; items: Notice[] | null; prefs: NotifyPrefs | null; refresh: () => Promise<void>; markRead: (ids?: string[]) => Promise<void> };
const NotifyCtx = createContext<Ctx>(null!);
export const useNotifications = () => useContext(NotifyCtx);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notice[] | null>(null);
  const [prefs, setPrefs] = useState<NotifyPrefs | null>(null);
  const refresh = useCallback(async () => {
    try {
      const r = await api<{ items: Notice[]; unread: number; prefs: NotifyPrefs }>('/notifications');
      setItems(r.items); setUnread(r.unread); setPrefs(r.prefs);
    } catch { /* quiet */ }
  }, []);
  const markRead = useCallback(async (ids?: string[]) => {
    await api('/notifications/read', { body: { ids } }).catch(() => {});
    await refresh();
  }, [refresh]);
  useEffect(() => {
    refresh();
    // Light polling while the tab is open, plus a refresh whenever it comes back into view.
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 45_000);
    const onVis = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVis);
    navigator.serviceWorker?.addEventListener?.('message', refresh);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); navigator.serviceWorker?.removeEventListener?.('message', refresh); };
  }, [refresh]);
  useEffect(() => { document.title = unread ? `(${unread}) Reveillerstudios CRM` : 'Reveillerstudios CRM'; }, [unread]);
  return <NotifyCtx.Provider value={{ unread, items, prefs, refresh, markRead }}>{children}</NotifyCtx.Provider>;
}

export const timeAgo = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
};

const KIND_ICON: Record<string, string> = { assigned: '→', mention: '@', comment: '“', due: '◷', overdue: '!', done: '✓', status: '•' };

export function Bell() {
  const { unread, items, markRead, refresh } = useNotifications();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  useEffect(() => {
    if (!open) return;
    refresh();
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open, refresh]);
  const go = async (n: Notice) => { setOpen(false); if (!n.readAt) markRead([n.id]); nav(n.link); };
  return (
    <div className="bell" ref={ref}>
      <button className="btn icon" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5a5 5 0 0 0-5 5v3.2L3.5 13.5h13L15 10.7V7.5a5 5 0 0 0-5-5ZM8 15.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
        {unread > 0 && <span className="bell-dot">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Notifications">
          <div className="bell-h">
            <b>Notifications</b>
            <span className="row">
              {unread > 0 && <button className="linkish" onClick={() => markRead()}>Mark all read</button>}
              <button className="linkish" onClick={() => { setOpen(false); nav('/settings#notifications'); }}>Settings</button>
            </span>
          </div>
          {!items ? <div className="empty">Loading…</div> : !items.length ? (
            <div className="empty">Nothing yet. When someone assigns you a task or mentions you, it shows up here.</div>
          ) : (
            <ul className="bell-list">
              {items.map((n) => (
                <li key={n.id}>
                  <button className={n.readAt ? '' : 'unread'} onClick={() => go(n)}>
                    <span className={`bell-ic k-${n.kind}`} aria-hidden="true">{KIND_ICON[n.kind] || '•'}</span>
                    <span className="bell-txt"><b>{n.title}</b>{n.body && <small>{n.body}</small>}<i>{timeAgo(n.createdAt)}</i></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- phone / desktop push ----------
const b64ToBytes = (b64: string) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) || null;
}

function deviceName() {
  const ua = navigator.userAgent;
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /mac/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : 'Device';
  const br = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : '';
  return `${os}${br ? ` · ${br}` : ''}`;
}

/** Ask permission and register this device. Throws a readable error if it can't. */
export async function enablePush() {
  if (!pushSupported()) {
    if (isIos() && !isStandalone()) throw new Error('On iPhone, first add the CRM to your Home Screen (Share → Add to Home Screen), open it from there, then turn alerts on.');
    throw new Error('This browser can’t show push notifications.');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.');
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>('/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  const j = sub.toJSON();
  await api('/push/subscribe', { body: { endpoint: j.endpoint, keys: j.keys, device: deviceName() } });
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (sub) { await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
}
