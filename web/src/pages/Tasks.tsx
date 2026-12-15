import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Modal from '../components/Modal';
import { api } from '../lib/api';
import { canEdit, useAuth, useBooks, useToast } from '../lib/store';
import { dueLabel, longDate, shortDate, todayStr, useLaunchMeta } from '../lib/launch';
import { timeAgo, useNotifications } from '../lib/notify';
import type { Drop, Task, TaskComment, TaskMeta, Teammate, User } from '../lib/types';

const TABS = [['mine', 'My tasks'], ['today', 'Today'], ['week', 'This week'], ['calendar', 'Calendar'], ['open', 'All open'], ['done', 'Done']] as const;
type Tab = (typeof TABS)[number][0];
export const TASK_PILL: Record<string, string> = { 'To do': '', 'In progress': 'accent', Waiting: 'warn', Done: 'good' };
const addDays = (d: string, n: number) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const firstName = (n: string | null) => (n || '').split(/\s+/)[0];

export default function Tasks() {
  const { user } = useAuth();
  const editor = canEdit(user);
  const toast = useToast();
  const { refresh: refreshBell } = useNotifications();
  const { drops, team } = useLaunchMeta();
  const [params, setParams] = useSearchParams();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [meta, setMeta] = useState<TaskMeta | null>(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const tab = (params.get('tab') as Tab) || 'mine';
  const cat = params.get('cat') || '';
  const who = params.get('who') || '';

  const load = useCallback(async () => {
    try { const r = await api<{ tasks: Task[] } & TaskMeta>('/tasks'); setTasks(r.tasks); setMeta(r); setErr(''); } catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Open a task straight from a notification link (?task=id).
  const openId = params.get('task');
  useEffect(() => {
    if (!openId || !tasks) return;
    const t = tasks.find((x) => x.id === openId);
    if (t) setEditing(t);
    else api<{ task: Task }>(`/tasks/${openId}`).then((r) => setEditing(r.task)).catch(() => toast('That task was deleted.'));
  }, [openId, tasks, toast]);
  const closeModal = () => { setEditing(null); if (openId) { params.delete('task'); setParams(params, { replace: true }); } };
  const setParam = (k: string, v: string) => { if (v) params.set(k, v); else params.delete(k); params.delete('task'); setParams(params, { replace: true }); };

  const t = todayStr();
  const mineCount = (tasks || []).filter((x) => x.assigneeId === user?.id && x.status !== 'Done').length;
  const filtered = useMemo(() => {
    let xs = tasks || [];
    if (cat) xs = xs.filter((x) => x.category === cat);
    if (who && tab !== 'mine') xs = xs.filter((x) => (who === 'none' ? !x.assigneeId : x.assigneeId === who));
    const open = xs.filter((x) => x.status !== 'Done');
    switch (tab) {
      case 'mine': return open.filter((x) => x.assigneeId === user?.id);
      case 'today': return open.filter((x) => (x.dueDate && x.dueDate <= t) || x.focusDate === t);
      case 'week': return open.filter((x) => x.dueDate && x.dueDate <= addDays(t, 7));
      case 'calendar': return open.filter((x) => x.dueDate);
      case 'done': return xs.filter((x) => x.status === 'Done').sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || ''));
      default: return open;
    }
  }, [tasks, cat, who, tab, t, user?.id]);

  const groups = useMemo(() => {
    const g = (label: string, rows: Task[]) => ({ label, rows });
    if (tab === 'done') return [g('', filtered)];
    if (tab === 'calendar') {
      const late = filtered.filter((x) => x.dueDate! < t);
      const days = [...new Set(filtered.filter((x) => x.dueDate! >= t).map((x) => x.dueDate!))].sort();
      return [g('Overdue', late), ...days.map((d) => g(d === t ? `Today · ${longDate(d)}` : longDate(d), filtered.filter((x) => x.dueDate === d)))];
    }
    if (tab === 'open') return (meta?.categories || []).map((c) => g(c, filtered.filter((x) => x.category === c)));
    const focus = filtered.filter((x) => x.focusDate === t);
    const rest = filtered.filter((x) => x.focusDate !== t);
    return [
      g('Today’s focus', focus),
      g('Overdue', rest.filter((x) => x.dueDate && x.dueDate < t)),
      g('Due today', rest.filter((x) => x.dueDate === t)),
      g('Next 7 days', rest.filter((x) => x.dueDate && x.dueDate > t && x.dueDate <= addDays(t, 7))),
      g('Later', rest.filter((x) => x.dueDate && x.dueDate > addDays(t, 7))),
      g('No date', rest.filter((x) => !x.dueDate)),
    ];
  }, [filtered, tab, t, meta]);

  const patch = async (task: Task, body: Partial<{ status: string; focus: boolean }>, msg?: string) => {
    setTasks((xs) => xs && xs.map((x) => (x.id === task.id ? { ...x, ...(body.status ? { status: body.status as Task['status'] } : {}), ...(body.focus !== undefined ? { focusDate: body.focus ? t : null } : {}) } : x)));
    try { await api(`/tasks/${task.id}`, { method: 'PATCH', body }); if (msg) toast(msg); load(); refreshBell(); } catch (e: any) { toast(e.message); load(); }
  };
  const focusCount = (tasks || []).filter((x) => x.assigneeId === user?.id && x.focusDate === t && x.status !== 'Done').length;
  const toggleFocus = (task: Task) => {
    if (task.focusDate !== t && focusCount >= 3) return toast('Your focus holds 3 tasks. Unpin one first.');
    patch(task, { focus: task.focusDate !== t });
  };

  if (err) return <div className="banner crit">{err}</div>;
  if (!tasks || !meta) return <div className="center muted">Loading…</div>;

  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <div>
            <h2>Tasks</h2>
            <p>Assign work to anyone on the team. They get a notification in the app, on their phone and by email. Pin up to three tasks to your focus for today.</p>
          </div>
          {editor && <button className="btn primary" onClick={() => setEditing('new')}>+ New task</button>}
        </div>
        <div className="task-tabs" role="tablist" aria-label="Task views">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setParam('tab', k === 'mine' ? '' : k)}>
              {label}{k === 'mine' && mineCount > 0 && <span className="navcount">{mineCount}</span>}
            </button>
          ))}
        </div>
        <div className="task-filters">
          <div className="cat-chips" role="group" aria-label="Category">
            <button className={!cat ? 'on' : ''} onClick={() => setParam('cat', '')}>All categories</button>
            {meta.categories.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setParam('cat', cat === c ? '' : c)}>{c}</button>)}
          </div>
          {tab !== 'mine' && (
            <select aria-label="Assigned to" value={who} onChange={(e) => setParam('who', e.target.value)}>
              <option value="">Everyone</option>
              {team.map((m) => <option key={m.id} value={m.id}>{m.id === user?.id ? `${m.name} (me)` : m.name}</option>)}
              <option value="none">Unassigned</option>
            </select>
          )}
        </div>
      </section>

      <section className="panel">
        {!filtered.length ? (
          <div className="empty">
            {tab === 'mine' ? 'Nothing assigned to you. Clear runway.' : tab === 'done' ? 'Nothing finished in the last 60 days.' : 'No tasks here.'}
            {editor && tasks.length === 0 && <><br /><button className="btn primary" style={{ marginTop: 12 }} onClick={() => setEditing('new')}>+ Add the first task</button></>}
          </div>
        ) : groups.filter((g) => g.rows.length).map((g) => (
          <div key={g.label || 'all'} className="li-group">
            {g.label && <h3 className={`li-h${g.label === 'Overdue' ? ' neg' : ''}`}>{g.label} <span className="muted">{g.rows.length}</span></h3>}
            <ul className="task-list">
              {g.rows.map((x) => (
                <TaskRow key={x.id} task={x} me={user} editor={editor} today={t} showAssignee={tab !== 'mine'}
                  onOpen={() => setEditing(x)} onDone={() => patch(x, { status: x.status === 'Done' ? 'To do' : 'Done' }, x.status === 'Done' ? 'Moved back to To do' : 'Done')} onFocus={() => toggleFocus(x)} />
              ))}
            </ul>
          </div>
        ))}
      </section>

      {editing && (
        <TaskModal task={editing === 'new' ? null : editing} meta={meta} team={team} drops={drops || []} me={user!} editor={editor}
          defaults={{ category: cat, assigneeId: tab === 'mine' ? user?.id : who && who !== 'none' ? who : '' }}
          onClose={closeModal} onSaved={() => { load(); refreshBell(); }} />
      )}
    </>
  );
}

function TaskRow({ task: x, me, editor, today, showAssignee, onOpen, onDone, onFocus }: {
  task: Task; me: User | null; editor: boolean; today: string; showAssignee: boolean; onOpen: () => void; onDone: () => void; onFocus: () => void;
}) {
  const done = x.status === 'Done';
  const mine = x.assigneeId === me?.id;
  const d = dueLabel(x.dueDate, done);
  const canTick = editor || mine;
  return (
    <li className={`${done ? 'done' : ''}${x.priority === 'High' && !done ? ' high' : ''}`}>
      <button className={`tick${done ? ' on' : ''}`} aria-label={done ? `Mark ${x.title} not done` : `Mark ${x.title} done`} disabled={!canTick} onClick={onDone}>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 6.2 2.4 2.3 4.6-5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
      </button>
      <div className="li-main">
        <button className="linkish li-title" onClick={onOpen}>{x.title}</button>
        <div className="li-meta">
          <span>{x.category}</span>
          {showAssignee && <span className={mine ? 'me' : ''}>{x.assigneeName ? (mine ? 'You' : x.assigneeName) : 'Unassigned'}</span>}
          {x.status !== 'To do' && !done && <span className={`pill ${TASK_PILL[x.status]}`}>{x.status}</span>}
          {x.dropName && <span>{x.dropName}</span>}
          {x.runName && <span>Run: {x.runName}</span>}
          {x.supplierName && !x.runName && <span>{x.supplierName}</span>}
          {x.commentCount > 0 && <span>{x.commentCount} comment{x.commentCount === 1 ? '' : 's'}</span>}
        </div>
      </div>
      <div className="li-due">
        <span className={d.late ? 'neg' : ''}>{done && x.doneAt ? `Done ${shortDate(x.doneAt.slice(0, 10))}` : d.text}</span>
        {x.priority === 'High' && !done && <small className="hi">High priority</small>}
      </div>
      {mine && !done ? (
        <button className={`pin${x.focusDate === today ? ' on' : ''}`} aria-pressed={x.focusDate === today} aria-label={x.focusDate === today ? 'Remove from today’s focus' : 'Add to today’s focus'} title={x.focusDate === today ? 'In today’s focus' : 'Pin to today’s focus'} onClick={onFocus}>
          <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6Z" fill={x.focusDate === today ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
        </button>
      ) : <span className="pin-space" />}
    </li>
  );
}

function TaskModal({ task, meta, team, drops, me, editor, defaults, onClose, onSaved }: {
  task: Task | null; meta: TaskMeta; team: Teammate[]; drops: Drop[]; me: User; editor: boolean;
  defaults: { category?: string; assigneeId?: string }; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const { runs, suppliers } = useBooks();
  const t = todayStr();
  const [title, setTitle] = useState(task?.title || '');
  const [description, setDescription] = useState(task?.description || '');
  const [category, setCategory] = useState(task?.category || defaults.category || 'Operations');
  const [status, setStatus] = useState(task?.status || 'To do');
  const [priority, setPriority] = useState(task?.priority || 'Normal');
  const [assigneeId, setAssigneeId] = useState(task ? task.assigneeId || '' : defaults.assigneeId || '');
  const [dueDate, setDueDate] = useState(task?.dueDate || '');
  const [focus, setFocus] = useState(task?.focusDate === t);
  const [dropId, setDropId] = useState(task?.dropId || '');
  const [runId, setRunId] = useState(task?.runId || '');
  const [supplierId, setSupplierId] = useState(task?.supplierId || '');
  const [showLinks, setShowLinks] = useState(!!(task?.dropId || task?.runId || task?.supplierId));
  const assigneeOnly = !editor; // viewers can only move their own task along
  const quick = [['Today', t], ['Tomorrow', addDays(t, 1)], ['In a week', addDays(t, 7)]] as const;

  const save = async () => {
    const body = assigneeOnly ? { status, focus } : {
      title: title.trim(), description, category, status, priority, assigneeId: assigneeId || null, dueDate: dueDate || null,
      focus: assigneeId === me.id ? focus : undefined, dropId: dropId || null, runId: runId || null, supplierId: supplierId || null,
    };
    if (task) await api(`/tasks/${task.id}`, { method: 'PATCH', body }); else await api('/tasks', { body });
    onSaved();
    const name = team.find((m) => m.id === assigneeId)?.name;
    toast(!task && name && assigneeId !== me.id ? `Task sent to ${firstName(name)}` : task ? 'Task updated' : 'Task added');
  };
  const remove = async () => { if (!task) return; await api(`/tasks/${task.id}`, { method: 'DELETE' }); onSaved(); toast('Task deleted'); };

  return (
    <Modal title={task ? (assigneeOnly ? task.title : 'Task') : 'New task'} onClose={onClose} onSubmit={save} onDelete={task && editor ? remove : undefined}
      deleteLabel="Delete task" submitLabel={task ? 'Save' : assigneeId && assigneeId !== me.id ? 'Assign task' : 'Add task'} wide>
      {assigneeOnly ? (
        <>
          {task?.description && <p className="full task-desc">{task.description}</p>}
          <p className="hint full">{[task?.category, task?.dueDate ? `Due ${longDate(task.dueDate)}` : '', task?.createdByName ? `From ${task.createdByName}` : ''].filter(Boolean).join(' · ')}</p>
          <label>Status<select value={status} onChange={(e) => setStatus(e.target.value as Task['status'])}>{meta.statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
          {task?.assigneeId === me.id && <label className="check"><input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)} /> In my focus today</label>}
        </>
      ) : (
        <>
          <label className="full">Task<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Confirm skirt changes with Jenny, Book lookbook studio, Send label artwork" autoFocus={!task} required maxLength={200} /></label>
          <label>Assign to
            <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">No one yet</option>
              {team.map((m) => <option key={m.id} value={m.id}>{m.id === me.id ? `${m.name} (me)` : m.name}</option>)}
            </select>
          </label>
          <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}>{meta.categories.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Due
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <span className="quick-dates">{quick.map(([l, v]) => <button type="button" key={l} className={dueDate === v ? 'on' : ''} onClick={() => setDueDate(v)}>{l}</button>)}{dueDate && <button type="button" onClick={() => setDueDate('')}>Clear</button>}</span>
          </label>
          <label>Priority
            <span className="seg">{meta.priorities.map((p) => <button type="button" key={p} className={priority === p ? `on ${p === 'High' ? 'hi' : ''}` : ''} onClick={() => setPriority(p as Task['priority'])}>{p}</button>)}</span>
          </label>
          {task && <label>Status<select value={status} onChange={(e) => setStatus(e.target.value as Task['status'])}>{meta.statuses.map((s) => <option key={s}>{s}</option>)}</select></label>}
          {assigneeId === me.id && <label className="check"><input type="checkbox" checked={focus} onChange={(e) => setFocus(e.target.checked)} /> Pin to my focus today</label>}
          <label className="full">Details<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} placeholder="What does done look like? Links, sizes, who to contact." /></label>
          {showLinks ? (
            <>
              <label>Drop<select value={dropId} onChange={(e) => setDropId(e.target.value)}><option value="">None</option>{drops.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
              <label>Production run<select value={runId} onChange={(e) => { setRunId(e.target.value); const r = runs.find((x) => x.id === e.target.value); if (r?.supplierId && !supplierId) setSupplierId(r.supplierId); }}><option value="">None</option>{runs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
              <label>Supplier<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">None</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            </>
          ) : <p className="full"><button type="button" className="linkish" onClick={() => setShowLinks(true)}>+ Link to a drop, production run or supplier</button></p>}
          {!task && assigneeId && assigneeId !== me.id && <p className="hint full">{firstName(team.find((m) => m.id === assigneeId)?.name || '')} will get a notification as soon as you assign it.</p>}
        </>
      )}
      {task && <Comments task={task} team={team} me={me} />}
    </Modal>
  );
}

function Comments({ task, team, me }: { task: Task; team: Teammate[]; me: User }) {
  const toast = useToast();
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const load = useCallback(async () => setComments((await api<{ comments: TaskComment[] }>(`/tasks/${task.id}`)).comments), [task.id]);
  useEffect(() => { load().catch(() => setComments([])); }, [load]);
  const others = team.filter((m) => m.id !== me.id);
  const mention = (m: Teammate) => { setBody((b) => `${b}${b && !b.endsWith(' ') ? ' ' : ''}@${firstName(m.name)} `); box.current?.focus(); };
  const post = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try { await api(`/tasks/${task.id}/comments`, { body: { body } }); setBody(''); await load(); }
    catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const remove = async (id: string) => { try { await api(`/task-comments/${id}`, { method: 'DELETE' }); await load(); } catch (e: any) { toast(e.message); } };
  const render = (s: string) => s.split(/(@[\p{L}][\p{L}'-]*)/u).map((part, k) => (part.startsWith('@') ? <b key={k} className="mention">{part}</b> : part));
  return (
    <div className="full comments">
      <h3 className="li-h">Comments</h3>
      {!comments ? <p className="muted small">Loading…</p> : comments.length === 0 ? <p className="muted small">No comments yet.</p> : (
        <ul className="comment-list">
          {comments.map((c) => (
            <li key={c.id}>
              <div className="c-h"><b>{c.authorName || 'Someone'}</b><span>{timeAgo(c.createdAt)}</span>
                {(c.authorId === me.id || me.role === 'OWNER') && <button type="button" className="linkish" onClick={() => remove(c.id)}>Delete</button>}</div>
              <p>{render(c.body)}</p>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={box} value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} rows={2} placeholder={others.length ? `Add a comment. Type @${firstName(others[0].name)} to notify them.` : 'Add a comment'}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); post(); } }} />
      <div className="row between">
        <span className="row mention-btns">{others.map((m) => <button type="button" key={m.id} className="btn small" onClick={() => mention(m)}>@{firstName(m.name)}</button>)}</span>
        <button type="button" className="btn" disabled={busy || !body.trim()} onClick={post}>{busy ? 'Posting…' : 'Post comment'}</button>
      </div>
    </div>
  );
}
