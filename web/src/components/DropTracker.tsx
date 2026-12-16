import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import Modal from './Modal';
import { api } from '../lib/api';
import { useToast } from '../lib/store';
import { daysBetween, longDate, shortDate } from '../lib/launch';
import { shrinkPhoto } from '../lib/photos';
import type { Drop, DropProduct, ProductStage, TrackerData } from '../lib/types';

type View = 'lines' | 'board' | 'timeline';
const VIEWS: [View, string][] = [['lines', 'Progress'], ['board', 'Board'], ['timeline', 'Timeline']];
const SOURCE_TEXT: Record<string, string> = { auto: 'from the CRM', manual: 'ticked by hand', implied: 'a later stage is done' };
const AUTO_HELP: Record<string, string> = {
  idea: 'Done as soon as the product is added.',
  search: 'Ticks when a linked run has a supplier.',
  sample: 'Ticks when a payment is recorded on a linked sample run.',
  approved: 'Tick by hand once you sign off the sample. Also ticks when the bulk deposit is paid.',
  deposit: 'Ticks when the deposit is recorded on the linked bulk run.',
  production: 'Ticks when the bulk run is In progress and a payment is recorded.',
  bulkpaid: 'Ticks when the final payment is recorded on the bulk run.',
  shipped: 'Tick by hand when the supplier sends tracking.',
  received: 'Tick by hand, or set the bulk run to Closed.',
  live: 'Ticks when the linked Shopify product is Active.',
  marketing: 'Ticks when a marketing step for this product is Live or Done.',
};
const initials = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Production progress for each product in a drop: subway lines, a stage board, and a timeline to launch. */
export default function DropTracker({ drop, editor }: { drop: Drop; editor: boolean }) {
  const toast = useToast();
  const [data, setData] = useState<TrackerData | null>(null);
  const [view, setView] = useState<View>(() => (localStorage.getItem('trackerView') as View) || 'lines');
  const [editing, setEditing] = useState<DropProduct | 'new' | null>(null);
  const [stageOf, setStageOf] = useState<{ p: DropProduct; s: ProductStage } | null>(null);
  const load = useCallback(async () => { try { setData(await api<TrackerData>(`/drops/${drop.id}/products`)); } catch (e: any) { toast(e.message); } }, [drop.id, toast]);
  useEffect(() => { load(); }, [load]);
  const pick = (v: View) => { setView(v); try { localStorage.setItem('trackerView', v); } catch { /* private mode */ } };

  const move = async (p: DropProduct, stage: string) => {
    try { await api(`/products/${p.id}/move`, { body: { stage } }); await load(); toast(`${p.name} moved`); } catch (e: any) { toast(e.message); }
  };

  if (!data) return <section className="panel"><div className="center muted">Loading…</div></section>;
  const { products, stages } = data;
  const behind = products.filter((p) => p.late).length;
  const ready = products.filter((p) => p.current >= stages.length).length;

  return (
    <section className="panel tracker">
      <div className="panel-h">
        <div>
          <h2>Production tracker</h2>
          <p>
            {products.length
              ? `${products.length} product${products.length === 1 ? '' : 's'} · ${ready} ready for launch${behind ? ` · ` : ''}`
              : 'Add each product in this drop to follow it from idea to marketing.'}
            {behind > 0 && <b className="neg">{behind} behind schedule</b>}
          </p>
        </div>
        <div className="row">
          {products.length > 0 && (
            <div className="toggle small" role="tablist" aria-label="Tracker view">
              {VIEWS.map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => pick(k)}>{l}</button>)}
            </div>
          )}
          {editor && <button className="btn primary" onClick={() => setEditing('new')}>+ Add product</button>}
        </div>
      </div>

      {!products.length ? (
        <div className="empty">No products yet. Add one per style, plus a “Labels & trims” row, then link each to its sample and bulk runs. Stages tick themselves as payments and statuses are recorded.</div>
      ) : view === 'lines' ? (
        <Lines data={data} editor={editor} onOpen={setEditing} onStage={(p, s) => setStageOf({ p, s })} />
      ) : view === 'board' ? (
        <Board data={data} editor={editor} onOpen={setEditing} onMove={move} />
      ) : (
        <Timeline data={data} onOpen={setEditing} onStage={(p, s) => setStageOf({ p, s })} />
      )}

      {editing && <ProductModal data={data} product={editing === 'new' ? null : editing} editor={editor} onClose={() => setEditing(null)} onSaved={load} onMove={move} />}
      {stageOf && <StageModal p={stageOf.p} s={stageOf.s} drop={data.drop} editor={editor} onClose={() => setStageOf(null)} onSaved={load} />}
    </section>
  );
}

function Thumb({ p }: { p: DropProduct }) {
  return p.imageUrl ? <img className="tr-thumb" src={p.imageUrl} alt="" loading="lazy" /> : <span className={`tr-thumb ph k-${p.kind.split(' ')[0].toLowerCase()}`} aria-hidden="true">{initials(p.name)}</span>;
}
const stageTitle = (s: ProductStage) => `${s.label}: ${s.done ? `done${s.date ? ` ${shortDate(s.date)}` : ''}${s.source ? ` (${SOURCE_TEXT[s.source]})` : ''}` : s.late ? `late, target was ${shortDate(s.target)}` : s.target ? `target ${shortDate(s.target)}` : 'not done'}`;

// ---------- 1. progress lines ----------
function Lines({ data, editor, onOpen, onStage }: { data: TrackerData; editor: boolean; onOpen: (p: DropProduct) => void; onStage: (p: DropProduct, s: ProductStage) => void }) {
  const { products, stages } = data;
  const defaults = products[0].stages;
  return (
    <div className="tr-lines" style={{ ['--n' as string]: stages.length }}>
      <div className="tr-row tr-head" aria-hidden="true">
        <span />
        <div className="tr-track">{stages.map((s, i) => <span key={s.key} className="tr-col-h"><b>{s.short}</b><small>{shortDate(defaults[i].targetSet ? null : defaults[i].target) || ''}</small></span>)}</div>
        <span />
      </div>
      {products.map((p) => {
        const cur = p.stages[p.current];
        const sup = p.runs.find((r) => r.role === 'BULK')?.supplierName || p.runs[0]?.supplierName;
        return (
          <div key={p.id} className={`tr-row${p.late ? ' is-late' : ''}`}>
            <button className="tr-name" onClick={() => onOpen(p)}>
              <Thumb p={p} />
              <span>
                <b>{p.name}</b>
                <small>{cur ? <>Now: <span className={cur.late ? 'neg' : ''}>{cur.label}</span></> : 'Ready for launch'}{sup ? ` · ${sup.replace(/ Co\.,? Ltd\.?| Ltd\.?|,? Inc\.?/g, '')}` : ''}</small>
              </span>
            </button>
            <ol className="tr-track" aria-label={`${p.name}: ${p.progress}% through production`}>
              {p.stages.map((s, i) => (
                <li key={s.key} className={`tr-stop${s.done ? ' done' : ''}${i === p.current ? ' now' : ''}${s.late ? ' late' : ''}${i < p.current ? ' passed' : ''}`}>
                  <button title={stageTitle(s)} aria-label={stageTitle(s)} onClick={() => onStage(p, s)} disabled={!editor && !s.note}>
                    {s.done && <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="m2 5.2 2 2 4-4.4" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}
                  </button>
                  <small className="tr-mob">{s.short}</small>
                </li>
              ))}
            </ol>
            <span className="tr-pct"><b>{p.progress}%</b></span>
          </div>
        );
      })}
      <p className="tr-legend muted small">
        <span><i className="lg done" /> Done</span><span><i className="lg now" /> Current stage</span><span><i className="lg late" /> Behind its target date</span>
        <span>Dates under each stage are targets counted back from launch. Click a dot to tick it or change its date.</span>
      </p>
    </div>
  );
}

// ---------- 2. board ----------
function Board({ data, editor, onOpen, onMove }: { data: TrackerData; editor: boolean; onOpen: (p: DropProduct) => void; onMove: (p: DropProduct, stage: string) => void }) {
  const { products, stages } = data;
  const [over, setOver] = useState<string | null>(null);
  const cols = [...stages.map((s) => ({ key: s.key, label: s.label })), { key: 'done', label: 'Ready' }];
  const drop = (e: DragEvent, key: string) => {
    e.preventDefault(); setOver(null);
    const p = products.find((x) => x.id === e.dataTransfer.getData('text/plain'));
    const idx = key === 'done' ? stages.length : stages.findIndex((s) => s.key === key);
    if (p && idx !== p.current) onMove(p, key);
  };
  return (
    <>
    <div className="tr-board">
      {cols.map((c, i) => {
        const here = products.filter((p) => p.current === i);
        return (
          <div key={c.key} className={`tr-colm${over === c.key ? ' over' : ''}${here.length ? '' : ' empty-col'}`}
            onDragOver={editor ? (e) => { e.preventDefault(); setOver(c.key); } : undefined} onDragLeave={() => setOver(null)} onDrop={editor ? (e) => drop(e, c.key) : undefined}>
            <h4><span>{i + 1 <= stages.length ? i + 1 : '✓'}</span>{c.label}<em>{here.length || ''}</em></h4>
            {here.map((p) => {
              const s = p.stages[p.current];
              return (
                <button key={p.id} className={`tr-card${p.late ? ' late' : ''}`} draggable={editor} onDragStart={(e) => e.dataTransfer.setData('text/plain', p.id)} onClick={() => onOpen(p)}>
                  <Thumb p={p} />
                  <span className="tr-card-b">
                    <b>{p.name}</b>
                    <small>{s ? (s.late ? <span className="neg">Late · was due {shortDate(s.target)}</span> : s.target ? `Target ${shortDate(s.target)}` : '') : 'All stages done'}</small>
                    <span className="tr-mini" aria-hidden="true">{p.stages.map((x) => <i key={x.key} className={x.done ? 'on' : ''} />)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
    {editor && <p className="tr-legend muted small">Drag a card to the stage it’s at, or open it and pick “Where it’s at”. Earlier stages get ticked for you.</p>}
    </>
  );
}

// ---------- 3. timeline to launch ----------
function Timeline({ data, onOpen, onStage }: { data: TrackerData; onOpen: (p: DropProduct) => void; onStage: (p: DropProduct, s: ProductStage) => void }) {
  const { products, drop, today } = data;
  const dates = products.flatMap((p) => p.stages.flatMap((s) => [s.target, s.date])).filter(Boolean) as string[];
  const start = [...dates, today].sort()[0];
  const end = [...dates, drop.launchDate || today].sort().slice(-1)[0];
  const span = Math.max(30, daysBetween(start, end) + 14);
  const x = (d: string) => `${(daysBetween(start, d) / span) * 100}%`;
  const months = useMemo(() => {
    const out: { label: string; at: string }[] = [];
    const d = new Date(`${start.slice(0, 8)}01T12:00:00Z`);
    while (true) {
      d.setUTCMonth(d.getUTCMonth() + 1);
      const iso = d.toISOString().slice(0, 10);
      if (daysBetween(start, iso) > span) break;
      out.push({ label: d.toLocaleDateString('en-CA', { month: 'short', timeZone: 'UTC' }), at: iso });
    }
    return out;
  }, [start, span]);
  return (
    <div className="tr-time">
      <div className="tt-row tt-head" aria-hidden="true">
        <span />
        <div className="tt-track">
          {months.map((m) => <span key={m.at} className="tt-month" style={{ left: x(m.at) }}>{m.label}</span>)}
          <span className="tt-flag today" style={{ left: x(today) }}>Today</span>
          {drop.launchDate && <span className="tt-flag launch" style={{ left: x(drop.launchDate) }}>Launch</span>}
        </div>
      </div>
      {products.map((p) => {
        const next = p.stages[p.current];
        const lastDone = [...p.stages].reverse().find((s) => s.done && (s.date || s.target));
        const reached = lastDone ? (lastDone.date || lastDone.target)! : null;
        return (
          <div key={p.id} className={`tt-row${p.late ? ' is-late' : ''}`}>
            <button className="tr-name" onClick={() => onOpen(p)}><Thumb p={p} /><span><b>{p.name}</b><small>{p.progress}% done</small></span></button>
            <div className="tt-track">
              {months.map((m) => <i key={m.at} className="tt-grid" style={{ left: x(m.at) }} />)}
              <i className="tt-now" style={{ left: x(today) }} />
              {drop.launchDate && <i className="tt-launch" style={{ left: x(drop.launchDate) }} />}
              {reached && <span className="tt-bar" style={{ left: x(start), width: `calc(${x(reached < today ? reached : today)} - ${x(start)})` }} />}
              {next?.late && next.target && <span className="tt-gap late" style={{ left: x(next.target), width: `calc(${x(today)} - ${x(next.target)})` }} />}
              {p.stages.map((s) => {
                const at = s.done ? s.date : s.target;
                if (!at) return null;
                return <button key={s.key} className={`tt-dot${s.done ? ' done' : ''}${s.late ? ' late' : ''}${s === next ? ' next' : ''}`} style={{ left: x(at) }} title={stageTitle(s)} aria-label={stageTitle(s)} onClick={() => onStage(p, s)} />;
              })}
              {next?.target && <span className={`tt-label${next.late ? ' neg' : ''}`} style={{ left: x(next.target) }}>{next.short} · {shortDate(next.target)}</span>}
            </div>
          </div>
        );
      })}
      <p className="tr-legend muted small">
        <span><i className="lg done" /> Done</span><span><i className="lg tgt" /> Target</span><span><i className="lg late" /> Late</span>
        <span>The label on each row is the next stage and when it’s due. Red shading is time lost behind that target.</span>
      </p>
    </div>
  );
}

// ---------- editors ----------
function StageModal({ p, s, drop, editor, onClose, onSaved }: { p: DropProduct; s: ProductStage; drop: Drop; editor: boolean; onClose: () => void; onSaved: () => void }) {
  const [state, setState] = useState(s.state);
  const [doneOn, setDoneOn] = useState(s.state === 'done' ? s.date || '' : '');
  const [target, setTarget] = useState(s.target || '');
  const [note, setNote] = useState(s.note);
  const save = async () => {
    await api(`/products/${p.id}/stages/${s.key}`, { method: 'PUT', body: { state, doneOn: state === 'done' ? doneOn || null : null, targetDate: target !== (s.target || '') ? target || null : undefined, note } });
    onSaved();
  };
  return (
    <Modal title={`${p.name} · ${s.label}`} onClose={onClose} onSubmit={editor ? save : undefined} submitLabel="Save">
      <p className="hint full">
        {s.done ? `Done${s.date ? ` on ${longDate(s.date)}` : ''}${s.source ? `, ${SOURCE_TEXT[s.source]}` : ''}.` : s.late ? `Behind: the target was ${longDate(s.target)}.` : 'Not done yet.'} {AUTO_HELP[s.key]}
      </p>
      {editor ? (
        <>
          <label>Status
            <span className="seg">
              {([['auto', 'Automatic'], ['done', 'Done'], ['not', 'Not done']] as const).map(([k, l]) => <button type="button" key={k} className={state === k ? 'on' : ''} onClick={() => setState(k)}>{l}</button>)}
            </span>
          </label>
          {state === 'done' && <label>Done on<input type="date" value={doneOn} onChange={(e) => setDoneOn(e.target.value)} /></label>}
          <label>Target date<input type="date" value={target} onChange={(e) => setTarget(e.target.value)} />
            {drop.launchDate && <span className="hint">{s.targetSet ? 'Set by hand. Clear it to count back from launch again.' : 'Counted back from launch.'}</span>}
          </label>
          <label className="full">Note<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Tracking UPS 1Z…, approved with longer sleeve" /></label>
        </>
      ) : s.note ? <p className="full">{s.note}</p> : null}
    </Modal>
  );
}

function ProductModal({ data, product, editor, onClose, onSaved, onMove }: {
  data: TrackerData; product: DropProduct | null; editor: boolean; onClose: () => void; onSaved: () => void; onMove: (p: DropProduct, stage: string) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(product?.name || '');
  const [kind, setKind] = useState(product?.kind || 'Garment');
  const [notes, setNotes] = useState(product?.notes || '');
  const [shop, setShop] = useState(product?.shopifyProductId || '');
  const [roles, setRoles] = useState<Record<string, '' | 'SAMPLE' | 'BULK'>>(() =>
    Object.fromEntries(data.runs.filter((r) => product && r.productId === product.id).map((r) => [r.id, r.runRole || 'BULK'])));
  const [showAll, setShowAll] = useState(false);
  const [pic, setPic] = useState<File | null>(null);
  const [picUrl, setPicUrl] = useState<string | null>(product?.imageUrl || null);
  const [dropPic, setDropPic] = useState(false);
  const choose = async (f?: File) => {
    if (!f) return;
    const small = await shrinkPhoto(f, 900, 0.88).catch(() => f);
    setPic(small); setDropPic(false); setPicUrl(URL.createObjectURL(small));
  };
  const free = data.runs.filter((r) => !r.productId || r.productId === product?.id);
  const shown = showAll ? free : free.filter((r) => roles[r.id] || r.status !== 'Closed');
  const save = async () => {
    const body = { name: name.trim(), kind, notes, shopifyProductId: shop || null, runs: Object.entries(roles).filter(([, v]) => v).map(([id, role]) => ({ id, role })) };
    let id = product?.id;
    if (product) await api(`/products/${product.id}`, { method: 'PATCH', body }); else id = (await api<{ id: string }>(`/drops/${data.drop.id}/products`, { body })).id;
    let picFailed = false;
    if (pic && id) { const form = new FormData(); form.append('file', pic, pic.name || 'picture.jpg'); await api(`/products/${id}/image`, { method: 'PUT', form }).catch(() => { picFailed = true; }); }
    else if (dropPic && id) await api(`/products/${id}/image`, { method: 'DELETE' }).catch(() => {});
    onSaved(); toast(picFailed ? 'Saved, but the picture didn’t upload. Try again.' : product ? 'Product saved' : 'Product added');
  };
  const remove = async () => { if (!product) return; await api(`/products/${product.id}`, { method: 'DELETE' }); onSaved(); toast('Product removed'); };
  return (
    <Modal title={product ? product.name : 'Add a product'} onClose={onClose} onSubmit={editor ? save : undefined} onDelete={product && editor ? remove : undefined} deleteLabel="Remove from drop" submitLabel={product ? 'Save' : 'Add product'} wide>
      {editor ? (
        <>
          <div className="full pic-row">
            {picUrl ? <img className="pic-big" src={picUrl} alt="" /> : <span className="pic-big ph" aria-hidden="true">{initials(name || '?')}</span>}
            <div>
              <span className="lbl">Picture <span className="hint">A mockup now, the sample photo once it arrives.</span></span>
              <span className="row">
                <label className="btn small filebtn">Take photo<input type="file" accept="image/*" capture="environment" onChange={(e) => choose(e.target.files?.[0])} /></label>
                <label className="btn small filebtn">Choose picture<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => choose(e.target.files?.[0])} /></label>
                {picUrl && <button type="button" className="btn small" onClick={() => { setPic(null); setPicUrl(null); setDropPic(true); }}>Remove</button>}
              </span>
            </div>
          </div>
          <label>Product<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Midi Skirt" required maxLength={120} autoFocus={!product} /></label>
          <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{data.kinds.map((k) => <option key={k}>{k}</option>)}</select></label>
          {product && (
            <label>Where it’s at
              <select value={product.current >= data.stages.length ? 'done' : data.stages[product.current].key} onChange={(e) => { onMove(product, e.target.value); onClose(); }}>
                {data.stages.map((s, i) => <option key={s.key} value={s.key}>{i + 1}. {s.label}</option>)}
                <option value="done">Ready for launch</option>
              </select>
            </label>
          )}
          <label>Shopify product
            <select value={shop} onChange={(e) => setShop(e.target.value)}>
              <option value="">Not on Shopify yet</option>
              {data.shopProducts.map((s) => <option key={s.id} value={s.id}>{s.title}{s.status !== 'ACTIVE' ? ` (${s.status.toLowerCase()})` : ''}</option>)}
            </select>
          </label>
          <div className="full">
            <span className="lbl">Production runs <span className="hint">Link the sample and the bulk order so payments move the stages.</span></span>
            {shown.length ? (
              <ul className="run-links">
                {shown.map((r) => (
                  <li key={r.id}>
                    <span><b>{r.name}</b><small>{[r.supplierName, r.status].filter(Boolean).join(' · ')}</small></span>
                    <select aria-label={`Link ${r.name}`} value={roles[r.id] || ''} onChange={(e) => setRoles((x) => ({ ...x, [r.id]: e.target.value as '' | 'SAMPLE' | 'BULK' }))}>
                      <option value="">Not linked</option><option value="SAMPLE">Sample</option><option value="BULK">Bulk order</option>
                    </select>
                  </li>
                ))}
              </ul>
            ) : <p className="muted small">No runs to link. <Link to="/production">Add one in Production</Link>.</p>}
            {!showAll && free.some((r) => r.status === 'Closed' && !roles[r.id]) && <button type="button" className="linkish" onClick={() => setShowAll(true)}>Show closed runs</button>}
          </div>
          <label className="full">Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Colourways, fabric, anything the team should know" /></label>
        </>
      ) : <p className="full">{product?.notes || 'No notes.'}</p>}
      {product && (
        <div className="full">
          <span className="lbl">Stages</span>
          <ul className="stage-list">
            {product.stages.map((s) => (
              <li key={s.key} className={s.done ? 'done' : s.late ? 'late' : ''}>
                <i aria-hidden="true" /><b>{s.label}</b>
                <span>{s.done ? `${s.date ? shortDate(s.date) : 'Done'}${s.source ? ` · ${SOURCE_TEXT[s.source]}` : ''}` : s.target ? `${s.late ? 'Was due' : 'Target'} ${shortDate(s.target)}` : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
