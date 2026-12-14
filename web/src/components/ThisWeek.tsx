import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { canEdit, useAuth, useToast } from '../lib/store';
import { ITEM_PILL, STEP_PILL, dueLabel, shortDate } from '../lib/launch';
import type { Week } from '../lib/types';

/** Dashboard panel: what needs action, what's due in the next 7 days, and the latest updates. */
export default function ThisWeek() {
  const { user } = useAuth();
  const editor = canEdit(user);
  const toast = useToast();
  const [w, setW] = useState<Week | null>(null);
  const load = useCallback(async () => { try { setW(await api<Week>('/week')); } catch { /* panel is optional */ } }, []);
  useEffect(() => { load(); }, [load]);
  if (!w) return null;

  const resolve = async (id: string) => {
    try { await api(`/updates/${id}`, { method: 'PATCH', body: { resolved: true } }); await load(); toast('Marked done'); } catch (e: any) { toast(e.message); }
  };
  const due = w.items.filter((i) => i.status !== 'Waiting' && i.status !== 'Blocked');
  const stuck = w.items.filter((i) => i.status === 'Waiting' || i.status === 'Blocked');
  const recent = w.updates.filter((u) => !u.actionNeeded || u.resolved).slice(0, 6);
  const nothing = !w.drops.length && !w.items.length && !w.steps.length && !w.updates.length;

  return (
    <section className="panel thisweek">
      <div className="panel-h">
        <div><h2>This week</h2><p>{shortDate(w.weekStart)} to {shortDate(w.weekEnd)}. What needs doing, what’s due in the next 7 days, and what’s changed.</p></div>
        <div className="row"><Link to="/updates">All updates</Link><Link to="/launch">Drops</Link><Link to="/marketing?view=calendar">Calendar</Link></div>
      </div>
      {nothing ? (
        <div className="empty">Nothing here yet. Add your 2027 drops under <Link to="/launch">Launch</Link>, and updates show up here as suppliers and the team move things along.</div>
      ) : (
        <>
          {w.drops.length > 0 && (
            <div className="tw-drops">
              {w.drops.map((d) => (
                <Link key={d.id} to={`/launch?drop=${d.id}`} className="tw-drop">
                  <b>{d.name}</b>
                  <span>{d.daysToLaunch == null ? 'Date not set' : d.daysToLaunch >= 0 ? `${d.daysToLaunch} days to launch` : 'Launch date passed'}</span>
                  <span className="bar"><i style={{ width: `${d.itemCount ? (d.itemsDone / d.itemCount) * 100 : 0}%` }} /></span>
                  <small>{d.itemsDone}/{d.itemCount} ready{d.itemsLate ? ` · ${d.itemsLate} late` : ''}</small>
                </Link>
              ))}
            </div>
          )}
          <div className="tw-grid">
            <div>
              <h3 className="li-h">Needs action <span className="muted">{w.actions.length}</span></h3>
              {w.actions.length ? (
                <ul className="tw-list">{w.actions.map((u) => (
                  <li key={u.id}>
                    <span>{u.actionNeeded}<small>{[u.supplierName, u.runName, shortDate(u.happenedOn)].filter(Boolean).join(' · ')}</small></span>
                    {editor && <button className="btn small" onClick={() => resolve(u.id)}>Done</button>}
                  </li>
                ))}</ul>
              ) : <p className="muted small">Nothing flagged.</p>}
              <h3 className="li-h">Waiting or blocked <span className="muted">{stuck.length}</span></h3>
              {stuck.length ? (
                <ul className="tw-list">{stuck.map((i) => (
                  <li key={i.id}><span>{i.title}<small>{i.waitingOn ? `On ${i.waitingOn}` : i.dropName}</small></span><span className={`pill ${ITEM_PILL[i.status]}`}>{i.status}</span></li>
                ))}</ul>
              ) : <p className="muted small">Nothing stuck.</p>}
            </div>
            <div>
              <h3 className="li-h">Due in the next 7 days <span className="muted">{due.length + w.steps.length}</span></h3>
              {due.length + w.steps.length ? (
                <ul className="tw-list">
                  {due.map((i) => { const d = dueLabel(i.dueDate); return (
                    <li key={i.id}><span>{i.title}<small>{[i.dropName, i.ownerName].filter(Boolean).join(' · ')}</small></span><span className={d.late ? 'neg nowrap' : 'muted nowrap'}>{d.text}</span></li>
                  ); })}
                  {w.steps.map((s) => { const d = dueLabel(s.dueDate); return (
                    <li key={s.id}><span>{s.title}<small>{s.channel} · {s.purpose}{s.ownerName ? ` · ${s.ownerName}` : ''}</small></span><span className={d.late ? 'neg nowrap' : 'muted nowrap'}>{d.text} <i className={`pill ${STEP_PILL[s.status]}`}>{s.status}</i></span></li>
                  ); })}
                </ul>
              ) : <p className="muted small">Nothing due.</p>}
              <h3 className="li-h">Latest updates</h3>
              {recent.length ? (
                <ul className="tw-list">{recent.map((u) => (
                  <li key={u.id}><span>{u.summary}<small>{[u.source === 'supplier-chat' ? 'Supplier chat' : null, u.supplierName, shortDate(u.happenedOn)].filter(Boolean).join(' · ')}</small></span></li>
                ))}</ul>
              ) : <p className="muted small">No updates this week.</p>}
            </div>
          </div>
          {w.orders && w.orders.count > 0 && <p className="hint"><Link to="/orders">{w.orders.count} Shopify order{w.orders.count === 1 ? '' : 's'} waiting to be packed</Link>{w.orders.late ? `, ${w.orders.late} over 3 days old` : ''}.</p>}
        </>
      )}
    </section>
  );
}
