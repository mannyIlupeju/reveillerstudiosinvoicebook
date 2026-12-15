import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth, useToast } from '../lib/store';
import { dueLabel, shortDate, todayStr } from '../lib/launch';
import { useNotifications } from '../lib/notify';
import type { Mine } from '../lib/types';

const addDays = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
type Row = { key: string; title: string; dueDate: string | null; where: string; link: string };

/** The signed-in person's own work: today's focus, what's due or late, and the next two weeks. */
export default function MyFocus() {
  const { user } = useAuth();
  const toast = useToast();
  const { unread } = useNotifications();
  const [m, setM] = useState<Mine | null>(null);
  const load = useCallback(async () => { try { setM(await api<Mine>('/tasks/mine')); } catch { /* optional */ } }, []);
  useEffect(() => { load(); }, [load, unread]);
  if (!m || !user) return null;
  const t = m.today || todayStr();

  const rows: Row[] = [
    ...m.tasks.map((x) => ({ key: `t${x.id}`, title: x.title, dueDate: x.dueDate, where: x.category, link: `/tasks?task=${x.id}` })),
    ...m.items.map((x) => ({ key: `i${x.id}`, title: x.title, dueDate: x.dueDate, where: `Launch · ${x.dropName}`, link: '/launch' })),
    ...m.steps.map((x) => ({ key: `s${x.id}`, title: x.title, dueDate: x.dueDate, where: `Marketing · ${x.channel}`, link: '/marketing' })),
  ];
  const focus = m.tasks.filter((x) => x.focusDate === t);
  const now = rows.filter((r) => r.dueDate && r.dueDate <= t).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const next = rows.filter((r) => r.dueDate && r.dueDate > t && r.dueDate <= addDays(t, 14)).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const late = now.filter((r) => r.dueDate! < t).length;
  const done = async (id: string) => {
    try { await api(`/tasks/${id}`, { method: 'PATCH', body: { status: 'Done' } }); toast('Done'); load(); } catch (e: any) { toast(e.message); }
  };

  return (
    <section className="panel myfocus">
      <div className="panel-h">
        <div>
          <h2 className="greet">{greeting()}, {user.name.split(' ')[0] || 'there'}.</h2>
          <p>{rows.length ? `${rows.length} open thing${rows.length === 1 ? '' : 's'} on you${late ? `, ${late} overdue` : ''}.` : 'Nothing assigned to you right now.'}</p>
        </div>
        <div className="row"><Link to="/tasks">My tasks</Link><Link to="/tasks?tab=open">Team tasks</Link></div>
      </div>
      <div className="mf-grid">
        <div>
          <h3 className="li-h">Today’s focus</h3>
          <ol className="focus-list">
            {[0, 1, 2].map((k) => {
              const x = focus[k];
              return x ? (
                <li key={x.id}>
                  <span className="n">{k + 1}</span>
                  <Link to={`/tasks?task=${x.id}`}>{x.title}</Link>
                  <button className="btn small" onClick={() => done(x.id)}>Done</button>
                </li>
              ) : <li key={k} className="empty-slot"><span className="n">{k + 1}</span><Link to="/tasks">Choose a priority</Link></li>;
            })}
          </ol>
        </div>
        <div>
          <h3 className="li-h">Today and overdue <span className="muted">{now.length}</span></h3>
          {now.length ? (
            <ul className="tw-list">{now.map((r) => { const d = dueLabel(r.dueDate); return (
              <li key={r.key}><span><Link to={r.link}>{r.title}</Link><small>{r.where}</small></span><span className={d.late ? 'neg nowrap' : 'muted nowrap'}>{d.text}</span></li>
            ); })}</ul>
          ) : <p className="muted small">Nothing due. Clear runway.</p>}
        </div>
        <div>
          <h3 className="li-h">Next 14 days <span className="muted">{next.length}</span></h3>
          {next.length ? (
            <ul className="tw-list">{next.slice(0, 8).map((r) => (
              <li key={r.key}><span><Link to={r.link}>{r.title}</Link><small>{r.where}</small></span><span className="muted nowrap">{shortDate(r.dueDate)}</span></li>
            ))}</ul>
          ) : <p className="muted small">Nothing scheduled.</p>}
        </div>
      </div>
    </section>
  );
}
