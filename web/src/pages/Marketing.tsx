import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Modal from '../components/Modal';
import { api } from '../lib/api';
import { canEdit, useAuth, useToast } from '../lib/store';
import { centsInput, fmt, toCents } from '../lib/format';
import { PURPOSE_HELP, STEP_PILL, dueLabel, relToLaunch, todayStr, useLaunchMeta } from '../lib/launch';
import type { Drop, LaunchMeta, MarketingStep, Teammate } from '../lib/types';

type View = 'plan' | 'calendar' | 'results';

export default function Marketing() {
  const { user } = useAuth();
  const editor = canEdit(user);
  const toast = useToast();
  const { drops, meta, team, err, reload: reloadMeta } = useLaunchMeta();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'plan';
  const dropId = params.get('drop') || 'all';
  const [steps, setSteps] = useState<MarketingStep[] | null>(null);
  const [editing, setEditing] = useState<MarketingStep | 'new' | { date: string } | null>(null);
  const load = useCallback(async () => setSteps((await api<{ steps: MarketingStep[] }>('/marketing')).steps), []);
  useEffect(() => { load(); }, [load]);
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v === 'all' || v === 'plan') p.delete(k); else p.set(k, v); setParams(p); };

  const shown = (steps || []).filter((s) => dropId === 'all' || (dropId === 'none' ? !s.dropId : s.dropId === dropId));
  const drop = drops?.find((d) => d.id === dropId) || null;

  const setStatus = async (s: MarketingStep, status: string) => {
    setSteps((xs) => xs && xs.map((x) => (x.id === s.id ? { ...x, status: status as MarketingStep['status'] } : x)));
    try { await api(`/marketing/${s.id}`, { method: 'PATCH', body: { status } }); reloadMeta(); } catch (e: any) { toast(e.message); load(); }
  };

  if (err) return <div className="banner crit">{err}</div>;
  if (!meta || !drops) return <div className="center muted">Loading…</div>;

  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <div>
            <h2>Marketing</h2>
            <p>Every step, why it’s there, when it goes out, and what it led to. Give each step one purpose so you can see later which kinds of work actually moved sales.</p>
          </div>
          {editor && <button className="btn primary" onClick={() => setEditing('new')}>+ Add step</button>}
        </div>
        <div className="filters">
          <div className="toggle" role="tablist" aria-label="View">
            {([['plan', 'Plan'], ['calendar', 'Calendar'], ['results', 'Results']] as [View, string][]).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => set('view', k)}>{l}</button>
            ))}
          </div>
          <select aria-label="Drop" value={dropId} onChange={(e) => set('drop', e.target.value)}>
            <option value="all">All drops</option>
            {drops.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            <option value="none">Not tied to a drop</option>
          </select>
        </div>
      </section>

      {!steps ? <div className="center muted">Loading…</div> : view === 'plan' ? (
        <PlanView steps={shown} meta={meta} drop={drop} editor={editor} onEdit={setEditing} onStatus={setStatus} />
      ) : view === 'calendar' ? (
        <CalendarView steps={shown} drops={drops} editor={editor} onEdit={setEditing} />
      ) : (
        <ResultsView steps={shown} meta={meta} />
      )}

      {editing && (
        <StepModal step={typeof editing === 'object' && 'id' in editing ? editing : null} presetDate={typeof editing === 'object' && 'date' in editing ? editing.date : undefined}
          presetDrop={dropId !== 'all' && dropId !== 'none' ? dropId : undefined} drops={drops} meta={meta} team={team}
          onClose={() => setEditing(null)} onSaved={async () => { await load(); reloadMeta(); }} />
      )}
    </>
  );
}

function PlanView({ steps, meta, drop, editor, onEdit, onStatus }: { steps: MarketingStep[]; meta: LaunchMeta; drop: Drop | null; editor: boolean; onEdit: (s: MarketingStep | 'new') => void; onStatus: (s: MarketingStep, v: string) => void }) {
  if (!steps.length) return <section className="panel"><div className="empty">No marketing steps yet. A good start: a teaser two to three weeks out (Desire), a fit and fabric post (Product education), launch-day email (Conversion), and a wear-it post a week after (Social proof).{editor && <> <button className="btn small" onClick={() => onEdit('new')}>Add a step</button></>}</div></section>;
  return (
    <section className="panel">
      {meta.purposes.filter((p) => steps.some((s) => s.purpose === p)).map((p) => {
        const rows = steps.filter((s) => s.purpose === p);
        return (
          <div key={p} className="li-group">
            <h3 className="li-h">{p} <span className="muted">{PURPOSE_HELP[p]}</span></h3>
            <ul className="li-list">
              {rows.map((s) => {
                const d = dueLabel(s.dueDate, ['Live', 'Done', 'Cancelled'].includes(s.status));
                return (
                  <li key={s.id} className={['Done', 'Cancelled'].includes(s.status) ? 'done' : ''}>
                    <div className="li-main">
                      {editor ? <button className="linkish li-title" onClick={() => onEdit(s)}>{s.title}</button> : <span className="li-title">{s.title}</span>}
                      <div className="li-meta">
                        <span>{s.channel} · {s.format}</span>
                        {s.ownerName && <span>{s.ownerName}</span>}
                        {!drop && s.dropName && <span>{s.dropName}</span>}
                        {s.why && <span className="why">Why: {s.why}</span>}
                      </div>
                    </div>
                    <div className="li-due">
                      <span className={d.late ? 'neg' : ''}>{d.text}</span>
                      <small>{relToLaunch(s.dueDate, drop?.launchDate || null)}</small>
                    </div>
                    {editor ? (
                      <select className={`status-select ${STEP_PILL[s.status]}`} aria-label={`Status of ${s.title}`} value={s.status} onChange={(e) => onStatus(s, e.target.value)}>
                        {meta.stepStatuses.map((x) => <option key={x}>{x}</option>)}
                      </select>
                    ) : <span className={`pill ${STEP_PILL[s.status]}`}>{s.status}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
function CalendarView({ steps, drops, editor, onEdit }: { steps: MarketingStep[]; drops: Drop[]; editor: boolean; onEdit: (s: MarketingStep | { date: string }) => void }) {
  const [month, setMonth] = useState(() => todayStr().slice(0, 7));
  const days = useMemo(() => {
    const first = new Date(`${month}-01T12:00:00Z`);
    const start = new Date(first); start.setUTCDate(1 - ((first.getUTCDay() + 6) % 7)); // Monday
    return Array.from({ length: 42 }, (_, k) => { const d = new Date(start); d.setUTCDate(start.getUTCDate() + k); return ymd(d); });
  }, [month]);
  const shift = (n: number) => { const d = new Date(`${month}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); setMonth(ymd(d).slice(0, 7)); };
  const t = todayStr();
  const undated = steps.filter((s) => !s.dueDate);
  return (
    <section className="panel">
      <div className="panel-h">
        <div><h2>{new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2><p>Marketing going out, with launch days marked. {editor ? 'Click a day to add a step on it.' : ''}</p></div>
        <div className="row"><button className="btn small" onClick={() => shift(-1)} aria-label="Previous month">←</button><button className="btn small" onClick={() => setMonth(t.slice(0, 7))}>Today</button><button className="btn small" onClick={() => shift(1)} aria-label="Next month">→</button></div>
      </div>
      <div className="cal" role="grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-hd">{d}</div>)}
        {days.map((d) => {
          const items = steps.filter((s) => s.dueDate === d);
          const launches = drops.filter((x) => x.launchDate === d);
          return (
            <div key={d} className={`cal-day${d.slice(0, 7) !== month ? ' out' : ''}${d === t ? ' today' : ''}`} onClick={(e) => { if (editor && e.target === e.currentTarget) onEdit({ date: d }); }}>
              <span className="cal-n">{Number(d.slice(8))}</span>
              {launches.map((l) => <span key={l.id} className="cal-launch">Launch · {l.name}</span>)}
              {items.map((s) => (
                <button key={s.id} className={`cal-item ${STEP_PILL[s.status]}`} title={`${s.title} · ${s.channel} · ${s.purpose} · ${s.status}`} onClick={() => onEdit(s)} disabled={!editor}>
                  <b>{s.channel}</b> {s.title}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {undated.length > 0 && <p className="hint">{undated.length} step{undated.length === 1 ? ' has' : 's have'} no date yet: {undated.slice(0, 4).map((s) => s.title).join(', ')}{undated.length > 4 ? '…' : ''}</p>}
    </section>
  );
}

function ResultsView({ steps, meta }: { steps: MarketingStep[]; meta: LaunchMeta }) {
  const live = steps.filter((s) => ['Live', 'Done'].includes(s.status));
  const sum = (xs: MarketingStep[], k: 'spendCents' | 'reach' | 'clicks' | 'orders' | 'revenueCents') => xs.reduce((n, s) => n + (Number(s[k]) || 0), 0);
  const rowsFor = (key: 'purpose' | 'channel', names: string[]) => names.map((n) => {
    const xs = live.filter((s) => s[key] === n);
    const spend = sum(xs, 'spendCents'); const orders = sum(xs, 'orders'); const rev = sum(xs, 'revenueCents');
    return { n, count: xs.length, spend, reach: sum(xs, 'reach'), clicks: sum(xs, 'clicks'), orders, rev, cpo: orders && spend ? spend / orders : null, roas: spend ? rev / spend : null };
  }).filter((r) => r.count);
  const table = (title: string, key: 'purpose' | 'channel', names: string[]) => {
    const rows = rowsFor(key, names);
    return (
      <section className="panel">
        <div className="panel-h"><div><h2>{title}</h2></div></div>
        {!rows.length ? <div className="empty">Nothing live yet. Results appear once steps are marked Live or Done and their numbers are filled in.</div> : (
          <div className="table-wrap"><table className="costs results">
            <thead><tr><th>{key === 'purpose' ? 'Purpose' : 'Channel'}</th><th className="amt">Steps</th><th className="amt">Spend</th><th className="amt">Reach</th><th className="amt">Clicks</th><th className="amt">Orders</th><th className="amt">Revenue</th><th className="amt">Cost / order</th><th className="amt">Return</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.n}><td>{r.n}</td><td className="amt">{r.count}</td><td className="amt">{fmt(r.spend)}</td><td className="amt">{r.reach.toLocaleString('en-CA')}</td><td className="amt">{r.clicks.toLocaleString('en-CA')}</td><td className="amt">{r.orders}</td><td className="amt">{fmt(r.rev)}</td><td className="amt">{r.cpo == null ? '—' : fmt(Math.round(r.cpo))}</td><td className="amt">{r.roas == null ? '—' : `${r.roas.toFixed(1)}×`}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    );
  };
  const spend = sum(live, 'spendCents'); const rev = sum(live, 'revenueCents'); const orders = sum(live, 'orders');
  return (
    <>
      <section className="tiles">
        <div className="tile"><span className="k">Live or done</span><span className="v">{live.length}</span><span className="s">of {steps.filter((s) => s.status !== 'Cancelled').length} steps</span></div>
        <div className="tile"><span className="k">Spend</span><span className="v">{fmt(spend)}</span><span className="s">on live steps</span></div>
        <div className="tile"><span className="k">Orders</span><span className="v">{orders}</span><span className="s">{orders ? `${fmt(Math.round(spend / orders))} per order` : 'from live steps'}</span></div>
        <div className="tile"><span className="k">Revenue</span><span className="v">{fmt(rev)}</span><span className="s">{spend ? `${(rev / spend).toFixed(1)}× spend` : 'attributed to steps'}</span></div>
      </section>
      {table('By purpose', 'purpose', meta.purposes)}
      {table('By channel', 'channel', meta.channels)}
      <p className="hint">Orders and revenue are whatever you attribute to each step (from Shopify discount codes, UTM links or Instagram insights). Count each order once, under the step that drove it.</p>
    </>
  );
}

function StepModal({ step, presetDate, presetDrop, drops, meta, team, onClose, onSaved }: {
  step: MarketingStep | null; presetDate?: string; presetDrop?: string; drops: Drop[]; meta: LaunchMeta; team: Teammate[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(step?.title || '');
  const [dropId, setDropId] = useState(step?.dropId || presetDrop || '');
  const [purpose, setPurpose] = useState(step?.purpose || 'Awareness');
  const [why, setWhy] = useState(step?.why || '');
  const [channel, setChannel] = useState(step?.channel || 'Instagram');
  const [format, setFormat] = useState(step?.format || 'Post');
  const [status, setStatus] = useState(step?.status || 'Planned');
  const [ownerId, setOwnerId] = useState(step?.ownerId || '');
  const [dueDate, setDueDate] = useState(step?.dueDate || presetDate || '');
  const [spend, setSpend] = useState(step?.spendCents ? centsInput(step.spendCents) : '');
  const [reach, setReach] = useState(step?.reach != null ? String(step.reach) : '');
  const [clicks, setClicks] = useState(step?.clicks != null ? String(step.clicks) : '');
  const [orders, setOrders] = useState(step?.orders != null ? String(step.orders) : '');
  const [revenue, setRevenue] = useState(step?.revenueCents != null ? centsInput(step.revenueCents) : '');
  const [link, setLink] = useState(step?.link || '');
  const [notes, setNotes] = useState(step?.notes || '');
  const [productId, setProductId] = useState(step?.productId || '');
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!dropId) { setProducts([]); return; }
    api<{ products: { id: string; name: string }[] }>(`/drops/${dropId}/products`).then((r) => setProducts(r.products)).catch(() => setProducts([]));
  }, [dropId]);
  const drop = drops.find((d) => d.id === dropId);
  const int = (v: string) => (v.trim() === '' ? null : Math.max(0, Math.round(Number(v.replace(/[,\s]/g, '')))));
  const save = async () => {
    const sc = spend.trim() ? toCents(spend) : 0; const rc = revenue.trim() ? toCents(revenue) : null;
    if (!Number.isFinite(sc) || (rc !== null && !Number.isFinite(rc))) throw new Error('Check the spend and revenue amounts.');
    for (const [n, v] of [['Reach', reach], ['Clicks', clicks], ['Orders', orders]]) if (v.trim() && !Number.isFinite(Number(v.replace(/[,\s]/g, '')))) throw new Error(`${n} should be a number.`);
    const body = { title: title.trim(), dropId: dropId || null, purpose, why, channel, format, status, ownerId: ownerId || null, dueDate: dueDate || null,
      spendCents: sc, reach: int(reach), clicks: int(clicks), orders: int(orders), revenueCents: rc, link: link.trim(), notes, productId: products.some((x) => x.id === productId) ? productId : null };
    if (step) await api(`/marketing/${step.id}`, { method: 'PATCH', body }); else await api('/marketing', { body });
    onSaved(); toast(step ? 'Step updated' : 'Step added');
  };
  const remove = async () => { if (!step) return; await api(`/marketing/${step.id}`, { method: 'DELETE' }); onSaved(); toast('Step removed'); };
  const showResults = ['Live', 'Done'].includes(status) || !!step?.reach || !!step?.orders;
  return (
    <Modal title={step ? 'Edit marketing step' : 'Add a marketing step'} onClose={onClose} onSubmit={save} onDelete={step ? remove : undefined} deleteLabel="Remove" submitLabel={step ? 'Save' : 'Add step'} wide>
      <label className="full">What goes out<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Teaser reel: cap close-ups, Launch email, Pop-up at Kensington" autoFocus required maxLength={200} /></label>
      <label>Purpose<select value={purpose} onChange={(e) => setPurpose(e.target.value)}>{meta.purposes.map((p) => <option key={p}>{p}</option>)}</select></label>
      <label>Drop<select value={dropId} onChange={(e) => setDropId(e.target.value)}><option value="">Not tied to a drop</option>{drops.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      {products.length > 0 && <label>Product<select value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">The whole drop</option>{products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
      <p className="hint full">{PURPOSE_HELP[purpose]}.</p>
      <label className="full">Why this step<input value={why} onChange={(e) => setWhy(e.target.value)} maxLength={1000} placeholder="What it should do for this drop, e.g. show the curved brim and embroidery up close so people want the cap before launch" /></label>
      <label>Channel<select value={channel} onChange={(e) => setChannel(e.target.value)}>{meta.channels.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Format<select value={format} onChange={(e) => setFormat(e.target.value)}>{meta.formats.map((f) => <option key={f}>{f}</option>)}</select></label>
      <label>Goes out on<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
      <label>Owner<select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}><option value="">No one yet</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      {dueDate && drop?.launchDate && <p className="hint full">{relToLaunch(dueDate, drop.launchDate)}.</p>}
      <label>Status<select value={status} onChange={(e) => setStatus(e.target.value as MarketingStep['status'])}>{meta.stepStatuses.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label>Spend (CAD)<input inputMode="decimal" value={spend} onChange={(e) => setSpend(e.target.value)} placeholder="0.00" /></label>
      {showResults && (
        <div className="full results-grid">
          <span className="lbl">Results</span>
          <label>Reach<input inputMode="numeric" value={reach} onChange={(e) => setReach(e.target.value)} /></label>
          <label>Clicks<input inputMode="numeric" value={clicks} onChange={(e) => setClicks(e.target.value)} /></label>
          <label>Orders<input inputMode="numeric" value={orders} onChange={(e) => setOrders(e.target.value)} /></label>
          <label>Revenue (CAD)<input inputMode="decimal" value={revenue} onChange={(e) => setRevenue(e.target.value)} /></label>
        </div>
      )}
      <label className="full">Link<input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://… the post, email or ad" maxLength={500} /></label>
      <label className="full">Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} placeholder="What worked, what didn’t, what to repeat" /></label>
      {!showResults && <p className="hint full">Once it’s Live, come back and add reach, clicks, orders and revenue so you can see what drove sales.</p>}
    </Modal>
  );
}
