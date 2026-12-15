import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useToast } from '../lib/store';
import { currentSubscription, disablePush, enablePush, isIos, isStandalone, pushSupported, useNotifications } from '../lib/notify';

/** Per-person notification choices: phone/desktop push on this device, email, and a morning email. */
export default function NotifySettings() {
  const toast = useToast();
  const { prefs, refresh } = useNotifications();
  const [here, setHere] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { currentSubscription().then((s) => setHere(!!s)).catch(() => setHere(false)); }, []);
  useEffect(() => { if (location.hash === '#notifications') document.getElementById('notifications')?.scrollIntoView(); }, []);
  if (!prefs) return null;

  const set = async (body: Record<string, boolean>) => {
    try { await api('/notifications/prefs', { method: 'PUT', body }); await refresh(); toast('Saved'); } catch (e: any) { toast(e.message); }
  };
  const turnOn = async () => {
    setBusy(true);
    try { await enablePush(); setHere(true); await refresh(); await api('/push/test', { body: {} }); toast('Alerts are on. A test notification is on its way.'); }
    catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const turnOff = async () => { setBusy(true); await disablePush(); setHere(false); await refresh(); setBusy(false); toast('Alerts turned off on this device'); };
  const test = async () => { try { await api('/push/test', { body: {} }); toast('Test sent'); } catch (e: any) { toast(e.message); } };
  const iosNeedsInstall = isIos() && !isStandalone();

  return (
    <section className="panel" id="notifications">
      <div className="panel-h"><div><h2>Notifications</h2><p>You’re notified when someone assigns you a task, mentions you with @, comments on your task, or when something of yours is due.</p></div></div>
      <div className="notify-rows">
        <div className="notify-row">
          <div>
            <b>Phone and desktop alerts</b>
            <p className="muted small">
              {here ? 'On for this device.' : 'Off for this device.'} {prefs.pushDevices > 0 && `${prefs.pushDevices} device${prefs.pushDevices === 1 ? '' : 's'} set up in total.`}
            </p>
            {iosNeedsInstall && !here && (
              <ol className="ios-steps">
                <li>Tap the Share button in Safari.</li>
                <li>Choose <b>Add to Home Screen</b>, then open the CRM from that icon.</li>
                <li>Come back to Settings and turn alerts on.</li>
              </ol>
            )}
            {!pushSupported() && !iosNeedsInstall && <p className="muted small">This browser can’t show notifications.</p>}
          </div>
          <span className="row">
            {here ? <><button className="btn small" onClick={test}>Send a test</button><button className="btn small" disabled={busy} onClick={turnOff}>Turn off here</button></>
              : <button className="btn primary" disabled={busy || (!pushSupported() && !iosNeedsInstall) || iosNeedsInstall} onClick={turnOn}>{busy ? 'Turning on…' : 'Turn on alerts'}</button>}
          </span>
        </div>
        <label className="notify-row">
          <div><b>Email when I’m assigned or mentioned</b><p className="muted small">{prefs.emailReady ? 'Sent right away.' : 'Email isn’t set up on the server yet, so these will start once it is.'}</p></div>
          <input type="checkbox" checked={prefs.notifyEmail} onChange={(e) => set({ notifyEmail: e.target.checked })} />
        </label>
        <label className="notify-row">
          <div><b>Morning email of my tasks</b><p className="muted small">Each day from 8am, a short list of what’s due or late for you this week. Skipped on days with nothing.</p></div>
          <input type="checkbox" checked={prefs.notifyDaily} onChange={(e) => set({ notifyDaily: e.target.checked })} />
        </label>
        <label className="notify-row">
          <div><b>Push on all my devices</b><p className="muted small">Turn off to pause phone alerts everywhere without removing devices.</p></div>
          <input type="checkbox" checked={prefs.notifyPush} onChange={(e) => set({ notifyPush: e.target.checked })} />
        </label>
      </div>
    </section>
  );
}
