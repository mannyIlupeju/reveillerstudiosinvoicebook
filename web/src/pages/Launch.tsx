import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Modal from '../components/Modal';
import DropTracker from '../components/DropTracker';
import { api } from '../lib/api';
import { canEdit, useAuth, useBooks, useToast } from '../lib/store';
import { STATUS_PILL } from '../lib/format';
import { DROP_PILL, ITEM_PILL, daysBetween, dueLabel, longDate, relToLaunch, todayStr, useLaunchMeta } from '../lib/launch';
import type { Drop, LaunchItem, LaunchMeta, Teammate } from '../lib/types';

export default function Launch() {
  const { user } = useAuth();
  const editor = canEdit(user);
  const { drops, meta, team, err, reload } = useLaunchMeta();
  const [params, setParams] = useSearchParams();
  const [editingDrop, setEditingDrop] = useState<Drop | 'new' | null>(null);
  const live = (drops || []).filter((d) => d.status !== 'Cancelled');
  const active = (drops || []).find((d) => d.id === params.get('drop')) || live[0] || (drops || [])[0];

  if (err) return <div className="banner crit">{err}</div>;
  if (!drops || !meta) return <div className="center muted">Loading…</div>;

  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <div>
            <h2>2027 drops</h2>
            <p>Everything that has to be ready for each drop: product, trims, content, the shop. Link items to production runs so supplier status shows here.</p>
          </div>
          {editor && <button className="btn primary" onClick={() => setEditingDrop('new')}>+ New drop</button>}
        </div>
        {drops.length > 0 && (
          <div className="drop-tabs" role="tablist" aria-label="Drops">
            {drops.map((d) => {
              const n = d.launchDate ? daysBetween(todayStr(), d.launchDate) : null;
              return (
                <button key={d.id} role="tab" aria-selected={active?.id === d.id} className={`drop-tab${active?.id === d.id ? ' on' : ''}`} onClick={() => setParams({ drop: d.id })}>
                  <b>{d.name}</b>
                  <span>{d.launchDate ? `${longDate(d.launchDate)}${n != null && n >= 0 && d.status !== 'Launched' ? ` · ${n} days` : ''}` : 'Date not set'}</span>
                  <span className="bar"><i style={{ width: `${d.itemCount ? (d.itemsDone / d.itemCount) * 100 : 0}%` }} /></span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {!drops.length && (
        <div className="welcome">
          <h2>No drops yet</h2>
          <p>Add each 2027 drop with a launch date, then list what has to be ready for it.</p>
          {editor && <button className="btn primary" onClick={() => setEditingDrop('new')}>+ Add the first drop</button>}
        </div>
      )}

      {active && <DropView key={active.id} drop={active} meta={meta} team={team} editor={editor} onEditDrop={() => setEditingDrop(active)} onChanged={reload} />}
      {editingDrop && <DropModal drop={editingDrop === 'new' ? null : editingDrop} onClose={() => setEditingDrop(null)} onSaved={async (id) => { await reload(); if (id) setParams({ drop: id }); }} />}
    </>
  );
}

function DropView({ drop, meta, team, editor, onEditDrop, onChanged }: { drop: Drop; meta: LaunchMeta; team: Teammate[]; editor: boolean; onEditDrop: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<LaunchItem[] | null>(null);
  const [editing, setEditing] = useState<LaunchItem | 'new' | null>(null);
  const [view, setView] = useState<'type' | 'date'>('type');
  const load = useCallback(async () => setItems((await api<{ items: LaunchItem[] }>(`/launch-items?drop=${drop.id}`)).items), [drop.id]);
  useEffect(() => { load(); }, [load]);
  const changed = async () => { await load(); onChanged(); };

  const setStatus = async (i: LaunchItem, status: string) => {
    setItems((xs) => xs && xs.map((x) => (x.id === i.id ? { ...x, status: status as LaunchItem['status'] } : x)));
    try { await api(`/launch-items/${i.id}`, { method: 'PATCH', body: { status } }); onChanged(); }
    catch (e: any) { toast(e.message); load(); }
  };

  const all = items || [];
  const done = all.filter((i) => i.status === 'Done').length;
  const late = all.filter((i) => i.status !== 'Done' && i.dueDate && i.dueDate < todayStr()).length;
  const stuck = all.filter((i) => i.status === 'Waiting' || i.status === 'Blocked').length;
  const n = drop.launchDate ? daysBetween(todayStr(), drop.launchDate) : null;
  const groups = view === 'type'
    ? meta.kinds.map((k) => ({ key: k, label: k, rows: all.filter((i) => i.kind === k) })).filter((g) => g.rows.length)
    : [{ key: 'all', label: 'By due date', rows: [...all].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')) }];

  return (
    <>
      <section className="tiles">
        <div className="tile"><span className="k">Launch</span><span className="v">{n == null ? '—' : n >= 0 ? `${n} days` : 'Passed'}</span><span className="s">{drop.launchDate ? longDate(drop.launchDate) : 'Set a date'} <span className={`pill ${DROP_PILL[drop.status]}`}>{drop.status}</span></span></div>
        <div className="tile"><span className="k">Ready</span><span className="v">{done} / {all.length}</span><span className="s">launch items done</span></div>
        <div className="tile"><span className="k">Late</span><span className={`v ${late ? 'neg' : ''}`}>{late}</span><span className="s">past their due date</span></div>
        <div className="tile"><span className="k">Waiting or blocked</span><span className={`v ${stuck ? 'warnc' : ''}`}>{stuck}</span><span className="s">on a supplier or someone</span></div>
      </section>

      <DropTracker key={drop.id} drop={drop} editor={editor} />

      <section className="panel">
        <div className="panel-h">
          <div>
            <h2>{drop.name}</h2>
            <p>{drop.goal || 'No goal written yet. What does this drop need to achieve?'}</p>
          </div>
          <div className="row">
            <Link className="btn" to={`/marketing?drop=${drop.id}`}>Marketing ({drop.stepCount})</Link>
            {editor && <button className="btn" onClick={onEditDrop}>Edit drop</button>}
            {editor && <button className="btn primary" onClick={() => setEditing('new')}>+ Add item</button>}
          </div>
        </div>
        {all.length > 0 && (
          <div className="toggle small" role="tablist" aria-label="Group items">
            <button role="tab" aria-selected={view === 'type'} className={view === 'type' ? 'on' : ''} onClick={() => setView('type')}>By type</button>
            <button role="tab" aria-selected={view === 'date'} className={view === 'date' ? 'on' : ''} onClick={() => setView('date')}>By due date</button>
          </div>
        )}
        {!items ? <div className="center muted">Loading…</div> : !all.length ? (
          <div className="empty">Nothing listed for this drop yet. Start with the products, then trims and packaging, the shoot, the shop pages, and anything operational.</div>
        ) : groups.map((g) => (
          <div key={g.key} className="li-group">
            {view === 'type' && <h3 className="li-h">{g.label} <span className="muted">{g.rows.filter((i) => i.status === 'Done').length}/{g.rows.length}</span></h3>}
            <ul className="li-list">
              {g.rows.map((i) => {
                const d = dueLabel(i.dueDate, i.status === 'Done');
                return (
                  <li key={i.id} className={i.status === 'Done' ? 'done' : ''}>
                    <div className="li-main">
                      {editor ? <button className="linkish li-title" onClick={() => setEditing(i)}>{i.title}</button> : <span className="li-title">{i.title}</span>}
                      <div className="li-meta">
                        {view === 'date' && <span>{i.kind}</span>}
                        {i.ownerName && <span>{i.ownerName}</span>}
                        {i.runName && <Link to={`/production/${i.runId}/costs`}>Run: {i.runName} <span className={`pill ${STATUS_PILL[i.runStatus || ''] ?? ''}`}>{i.runStatus}</span></Link>}
                        {i.supplierName && !i.runName && <span>{i.supplierName}</span>}
                        {(i.status === 'Waiting' || i.status === 'Blocked') && i.waitingOn && <span className="waiting">Waiting on {i.waitingOn}</span>}
                      </div>
                    </div>
                    <div className="li-due">
                      <span className={d.late ? 'neg' : ''}>{d.text}</span>
                      <small>{relToLaunch(i.dueDate, drop.launchDate)}</small>
                    </div>
                    {editor ? (
                      <select className={`status-select ${ITEM_PILL[i.status]}`} aria-label={`Status of ${i.title}`} value={i.status} onChange={(e) => setStatus(i, e.target.value)}>
                        {meta.itemStatuses.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    ) : <span className={`pill ${ITEM_PILL[i.status]}`}>{i.status}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>
      {editing && <ItemModal item={editing === 'new' ? null : editing} drop={drop} meta={meta} team={team} onClose={() => setEditing(null)} onSaved={changed} />}
    </>
  );
}

function DropModal({ drop, onClose, onSaved }: { drop: Drop | null; onClose: () => void; onSaved: (id?: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState(drop?.name || '');
  const [date, setDate] = useState(drop?.launchDate || '');
  const [status, setStatus] = useState(drop?.status || 'Planning');
  const [goal, setGoal] = useState(drop?.goal || '');
  const [notes, setNotes] = useState(drop?.notes || '');
  const save = async () => {
    const body = { name: name.trim(), launchDate: date || null, status, goal, notes };
    const r = drop ? await api<{ drop: Drop }>(`/drops/${drop.id}`, { method: 'PATCH', body }) : await api<{ drop: Drop }>('/drops', { body });
    onSaved(r.drop.id); toast(drop ? 'Drop updated' : `${body.name} added`);
  };
  const remove = async () => { if (!drop) return; await api(`/drops/${drop.id}`, { method: 'DELETE' }); onSaved(); toast('Drop deleted'); };
  return (
    <Modal title={drop ? `Edit ${drop.name}` : 'New drop'} onClose={onClose} onSubmit={save} onDelete={drop ? remove : undefined} deleteLabel="Delete drop" submitLabel={drop ? 'Save' : 'Add drop'}>
      <label className="full">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Winter capsule" autoFocus required maxLength={120} /></label>
      <label>Launch date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label>Status<select value={status} onChange={(e) => setStatus(e.target.value as Drop['status'])}>{['Planning', 'In progress', 'Launched', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="full">Goal<textarea value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={1000} placeholder="What should this drop achieve? e.g. sell 60 jackets in the first two weeks, 300 new email subscribers" /></label>
      <label className="full">Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></label>
      {drop && <p className="hint full">Deleting a drop also deletes its launch items. Marketing steps stay, without a drop.</p>}
    </Modal>
  );
}

function ItemModal({ item, drop, meta, team, onClose, onSaved }: { item: LaunchItem | null; drop: Drop; meta: LaunchMeta; team: Teammate[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { runs, suppliers } = useBooks();
  const [title, setTitle] = useState(item?.title || '');
  const [kind, setKind] = useState(item?.kind || 'Product');
  const [status, setStatus] = useState(item?.status || 'Not started');
  const [ownerId, setOwnerId] = useState(item?.ownerId || '');
  const [dueDate, setDueDate] = useState(item?.dueDate || '');
  const [waitingOn, setWaitingOn] = useState(item?.waitingOn || '');
  const [runId, setRunId] = useState(item?.runId || '');
  const [supplierId, setSupplierId] = useState(item?.supplierId || '');
  const [notes, setNotes] = useState(item?.notes || '');
  const pickRun = (id: string) => { setRunId(id); const r = runs.find((x) => x.id === id); if (r?.supplierId && !supplierId) setSupplierId(r.supplierId); };
  const save = async () => {
    const body = { dropId: drop.id, title: title.trim(), kind, status, ownerId: ownerId || null, dueDate: dueDate || null, waitingOn: waitingOn.trim(), runId: runId || null, supplierId: supplierId || null, notes };
    if (item) await api(`/launch-items/${item.id}`, { method: 'PATCH', body }); else await api('/launch-items', { body });
    onSaved(); toast(item ? 'Item updated' : 'Item added');
  };
  const remove = async () => { if (!item) return; await api(`/launch-items/${item.id}`, { method: 'DELETE' }); onSaved(); toast('Item removed'); };
  return (
    <Modal title={item ? 'Edit launch item' : `Add to ${drop.name}`} onClose={onClose} onSubmit={save} onDelete={item ? remove : undefined} deleteLabel="Remove" submitLabel={item ? 'Save' : 'Add item'} wide>
      <label className="full">What needs to be ready<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Washed denim caps (50), Clothing labels, Lookbook shoot, Product pages live" autoFocus required maxLength={200} /></label>
      <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{meta.kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
      <label>Status<select value={status} onChange={(e) => setStatus(e.target.value as LaunchItem['status'])}>{meta.itemStatuses.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label>Owner<select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}><option value="">No one yet</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label>Due<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
      {dueDate && drop.launchDate && <p className="hint full">{relToLaunch(dueDate, drop.launchDate)} ({longDate(drop.launchDate)})</p>}
      <label>Production run (optional)<select value={runId} onChange={(e) => pickRun(e.target.value)}><option value="">None</option>{runs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>Supplier (optional)<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">None</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      {(status === 'Waiting' || status === 'Blocked') && <label className="full">Waiting on<input value={waitingOn} onChange={(e) => setWaitingOn(e.target.value)} placeholder="e.g. Tracy: bulk finishes Jan 10, Jenny: needs our skirt comments" maxLength={200} /></label>}
      <label className="full">Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} /></label>
    </Modal>
  );
}
