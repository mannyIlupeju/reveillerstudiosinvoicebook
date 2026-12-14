import { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal';
import { api } from '../lib/api';
import { canEdit, useAuth, useBooks, useToast } from '../lib/store';
import { longDate, todayStr, useLaunchMeta } from '../lib/launch';
import type { Update } from '../lib/types';

export default function Updates() {
  const { user } = useAuth();
  const editor = canEdit(user);
  const owner = user?.role === 'OWNER';
  const toast = useToast();
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [emailOn, setEmailOn] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const load = useCallback(async () => {
    const [u, w] = await Promise.all([api<{ updates: Update[] }>('/updates?limit=150'), api<{ emailConfigured: boolean }>('/week')]);
    setUpdates(u.updates); setEmailOn(w.emailConfigured);
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch((e) => toast(e.message)); }, [load]);

  const openPreview = async () => {
    const r = await fetch('/api/digest/preview', { headers: { 'X-Requested-With': 'reveiller-books' }, credentials: 'same-origin' });
    setPreview(await r.text());
  };
  const sendTest = async (toMe: boolean) => {
    setSending(true);
    try { const r = await api<{ recipients: number }>('/digest/send', { body: { toMe } }); toast(`Sent to ${r.recipients} ${r.recipients === 1 ? 'person' : 'people'}`); }
    catch (e: any) { toast(e.message); } finally { setSending(false); }
  };
  const toggle = async (u: Update) => {
    try { await api(`/updates/${u.id}`, { method: 'PATCH', body: { resolved: !u.resolved } }); await load(); } catch (e: any) { toast(e.message); }
  };
  const remove = async (u: Update) => {
    try { await api(`/updates/${u.id}`, { method: 'DELETE' }); await load(); toast('Update removed'); } catch (e: any) { toast(e.message); }
  };

  const days = [...new Set((updates || []).map((u) => u.happenedOn))];
  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <div>
            <h2>Updates</h2>
            <p>Supplier news, status changes and anything the team should know. Updates with an action stay on the dashboard until someone marks them done.</p>
          </div>
          <div className="row">
            <button className="btn" onClick={openPreview}>Preview weekly email</button>
            {editor && <button className="btn primary" onClick={() => setAdding(true)}>+ Add update</button>}
          </div>
        </div>
        <p className="hint">
          {emailOn ? 'The weekly email goes to everyone on the team on Monday mornings.' : 'The weekly email isn’t switched on yet: the server needs an email service key (RESEND_API_KEY and DIGEST_FROM). You can still preview it.'}
          {owner && emailOn && <> <button className="btn small" disabled={sending} onClick={() => sendTest(true)}>Send me a test</button></>}
        </p>
      </section>

      <section className="panel">
        {!updates ? <div className="center muted">Loading…</div> : !updates.length ? (
          <div className="empty">No updates yet. Supplier check-ins and status changes will appear here.</div>
        ) : days.map((d) => (
          <div key={d} className="li-group">
            <h3 className="li-h">{longDate(d)}</h3>
            <ul className="li-list">
              {updates.filter((u) => u.happenedOn === d).map((u) => (
                <li key={u.id} className={u.resolved ? 'done' : ''}>
                  <div className="li-main">
                    <span className="li-title">{u.summary}</span>
                    <div className="li-meta">
                      <span>{u.source === 'supplier-chat' ? 'Supplier chat' : u.source === 'system' ? 'Automatic' : u.createdByName || 'Team'}</span>
                      {u.supplierName && <span>{u.supplierName}</span>}
                      {u.runName && <span>Run: {u.runName}</span>}
                      {u.dropName && <span>{u.dropName}</span>}
                      {u.actionNeeded && <span className={u.resolved ? '' : 'waiting'}>Action: {u.actionNeeded}{u.resolved ? ' (done)' : ''}</span>}
                    </div>
                    {u.detail && <p className="sub" style={{ margin: '4px 0 0' }}>{u.detail}</p>}
                  </div>
                  {editor && (
                    <div className="row">
                      {u.actionNeeded && <button className="btn small" onClick={() => toggle(u)}>{u.resolved ? 'Reopen' : 'Mark done'}</button>}
                      <button className="btn small" onClick={() => remove(u)} aria-label={`Remove update: ${u.summary}`}>Remove</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {adding && <AddUpdate onClose={() => setAdding(false)} onSaved={load} />}
      {preview && (
        <Modal title="Weekly email preview" onClose={() => setPreview(null)} wide>
          <iframe className="full digest-frame" title="Weekly email preview" srcDoc={preview} sandbox="" />
        </Modal>
      )}
    </>
  );
}

function AddUpdate({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { runs, suppliers } = useBooks();
  const { drops } = useLaunchMeta();
  const [summary, setSummary] = useState('');
  const [detail, setDetail] = useState('');
  const [action, setAction] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [runId, setRunId] = useState('');
  const [dropId, setDropId] = useState('');
  const [date, setDate] = useState(todayStr());
  const save = async () => {
    await api('/updates', { body: { summary: summary.trim(), detail, actionNeeded: action.trim(), supplierId: supplierId || null, runId: runId || null, dropId: dropId || null, happenedOn: date } });
    onSaved(); toast('Update added');
  };
  return (
    <Modal title="Add an update" onClose={onClose} onSubmit={save} submitLabel="Add update" wide>
      <label className="full">What happened<input value={summary} onChange={(e) => setSummary(e.target.value)} autoFocus required maxLength={500} placeholder="e.g. Tracy confirmed bulk caps finish Jan 10" /></label>
      <label className="full">Action needed (optional)<input value={action} onChange={(e) => setAction(e.target.value)} maxLength={500} placeholder="e.g. Send Jenny the skirt comments" /></label>
      <label>Supplier<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">None</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Production run<select value={runId} onChange={(e) => setRunId(e.target.value)}><option value="">None</option>{runs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      <label>Drop<select value={dropId} onChange={(e) => setDropId(e.target.value)}><option value="">None</option>{(drops || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="full">Details<textarea value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={4000} /></label>
    </Modal>
  );
}
