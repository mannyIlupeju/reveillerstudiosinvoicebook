import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { canEdit, useAuth, useBooks, useToast } from '../lib/store';
import { fmt, fmtCur, dayLabelY, toCents, centsInput, STATUS_PILL } from '../lib/format';
import { COST_CATEGORIES, groupOf, num, pricing, summarise } from '../lib/costing';
import CostLineModal from '../components/CostLineModal';
import type { CostLine, Run, UnlinkedCost } from '../lib/types';

type Resp = { lines: CostLine[]; unlinked: UnlinkedCost[] };
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`);

export default function CostSheet() {
  const { id } = useParams();
  const { user } = useAuth();
  const { runs, suppliers, reload } = useBooks();
  const toast = useToast();
  const editor = canEdit(user);
  const run = runs.find((r) => r.id === id);
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<CostLine | 'new' | null>(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try { setData(await api<Resp>(`/runs/${id}/costs`)); setErr(''); } catch (e: any) { setErr(e.message); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  const refresh = async () => { await Promise.all([load(), reload()]); };

  if (!run) return <div className="welcome"><h2>Run not found</h2><p><Link to="/production">Back to production runs</Link></p></div>;

  const lines = data?.lines || [];
  const sellable = run.sellableUnits || run.units;
  const s = summarise(lines, run.units, sellable);
  const target = num(run.targetMarginPct) / 100;
  const retail = pricing({ cost: s.perUnit, price: run.retailPriceCents, target });
  const wholesale = pricing({ cost: s.perUnit, price: run.wholesalePriceCents, target });
  const supplier = suppliers.find((x) => x.id === run.supplierId);
  const notInBooks = lines.filter((l) => l.stage === 'ACTUAL' && !l.txnId);
  const outOfSync = lines.filter((l) => l.txnId && l.txnAmountCents != null && l.txnAmountCents !== l.totalCadCents);

  const record = async (l: CostLine) => {
    setBusy(l.id);
    try { await api(`/costs/${l.id}/record`, { method: 'POST' }); await refresh(); toast(l.txnId ? 'Books updated to match' : 'Recorded in the books'); }
    catch (e: any) { toast(e.message); } finally { setBusy(''); }
  };
  const importAll = async () => {
    if (!data?.unlinked.length) return;
    setBusy('import');
    try {
      const r = await api<{ added: number }>(`/runs/${run.id}/costs/import`, { method: 'POST', body: { ids: data.unlinked.map((u) => u.id) } });
      await refresh();
      toast(`Added ${r.added} expense${r.added === 1 ? '' : 's'} from the books`);
    } catch (e: any) { toast(e.message); } finally { setBusy(''); }
  };

  return (
    <>
      <p className="crumbs"><Link to="/production">Production runs</Link> / Cost sheet</p>
      <section className="panel">
        <div className="panel-h">
          <div>
            <h2>{run.name}</h2>
            <p>
              {[run.line, `${run.units} made`, run.sellableUnits && run.sellableUnits !== run.units ? `${run.sellableUnits} sellable` : '', supplier?.name, dayLabelY(run.date)].filter(Boolean).join(' · ')}
              {' '}<span className={`pill ${STATUS_PILL[run.status] ?? ''}`}>{run.status}</span>
            </p>
          </div>
          {editor && <button className="btn primary" onClick={() => setEditing('new')}>+ Add cost</button>}
        </div>
        <p className="hint">
          List every cost of making this run: fabric, trims, sewing, washing, labels, freight, duties. Enter per-garment costs once and they’re multiplied by the units made.
          Landed cost per unit is the total divided by the units you can actually sell.
        </p>
      </section>

      {err && <div className="banner crit">{err}</div>}

      <section className="tiles">
        <div className="tile"><span className="k">Landed cost</span><span className="v">{fmt(s.total)}</span><span className="s">{lines.length} cost{lines.length === 1 ? '' : 's'}{s.estimate ? ` · ${fmt(s.estimate)} estimated` : ''}</span></div>
        <div className="tile"><span className="k">Cost per sellable unit</span><span className="v">{fmt(Math.round(s.perUnit))}</span><span className="s">{s.total ? `÷ ${sellable} sellable${sellable !== run.units ? ` (${fmt(Math.round(s.perMade))} per unit made)` : ''}` : 'Add costs to see this'}</span></div>
        <div className="tile"><span className="k">Margin at retail</span><span className={`v ${retail.margin != null && retail.margin < target ? 'neg' : ''}`}>{pct(retail.margin)}</span><span className="s">{run.retailPriceCents ? `at ${fmt(run.retailPriceCents)} · target ${Math.round(target * 100)}%` : 'Set a retail price below'}</span></div>
        <div className="tile"><span className="k">In the books</span><span className="v">{fmt(s.inBooks)}</span><span className="s">{notInBooks.length ? `${notInBooks.length} actual cost${notInBooks.length === 1 ? '' : 's'} not recorded yet` : 'Every actual cost is recorded'}</span></div>
      </section>

      {data && data.unlinked.length > 0 && (
        <div className="banner warn">
          <span>{data.unlinked.length} expense{data.unlinked.length === 1 ? ' is' : 's are'} already in the books for this run but not on the cost sheet ({fmt(data.unlinked.reduce((n, u) => n + u.amountCents, 0))}): {data.unlinked.slice(0, 3).map((u) => u.description || u.party || u.category).join(', ')}{data.unlinked.length > 3 ? '…' : ''}.</span>
          {editor && <button className="btn small" onClick={importAll} disabled={busy === 'import'}>{busy === 'import' ? 'Adding…' : 'Add them to the cost sheet'}</button>}
        </div>
      )}
      {outOfSync.length > 0 && (
        <div className="banner warn">{outOfSync.length} cost{outOfSync.length === 1 ? ' has' : 's have'} changed since {outOfSync.length === 1 ? 'it was' : 'they were'} recorded (usually because the run’s unit count changed). Use “Update books” on {outOfSync.length === 1 ? 'that line' : 'those lines'}.</div>
      )}

      <div className="grid2 cost-top">
        <section className="panel">
          <div className="panel-h"><div><h2>Where the money goes</h2><p>Share of landed cost, and per sellable unit.</p></div></div>
          {s.total ? (
            <>
              <div className="stackbar" role="img" aria-label={s.groups.map((g) => `${g.label} ${Math.round(g.share * 100)}%`).join(', ')}>
                {s.groups.map((g) => <span key={g.key} style={{ width: `${g.share * 100}%`, background: g.colour }} title={`${g.label} ${Math.round(g.share * 100)}%`} />)}
              </div>
              <table className="mini">
                <thead><tr><th>Group</th><th className="amt">Total</th><th className="amt">Per unit</th><th className="amt">Share</th></tr></thead>
                <tbody>
                  {s.groups.map((g) => (
                    <tr key={g.key}><td><i className="sw" style={{ background: g.colour }} />{g.label}</td><td className="amt">{fmt(g.cents)}</td><td className="amt">{fmt(Math.round(g.perUnit))}</td><td className="amt">{Math.round(g.share * 100)}%</td></tr>
                  ))}
                  <tr className="tot"><td>Landed cost</td><td className="amt">{fmt(s.total)}</td><td className="amt">{fmt(Math.round(s.perUnit))}</td><td className="amt">100%</td></tr>
                </tbody>
              </table>
            </>
          ) : <div className="empty">No costs yet.</div>}
        </section>

        <PricingPanel run={run} perUnit={s.perUnit} editor={editor} onSaved={refresh} retail={retail} wholesale={wholesale} target={target} />
      </div>

      <section className="panel">
        <div className="panel-h"><div><h2>Costs</h2><p>Grouped by type. Per-garment lines show the per-garment amount and the run total.</p></div>
          {editor && <button className="btn" onClick={() => setEditing('new')}>+ Add cost</button>}</div>
        {!data ? <div className="center muted">Loading…</div> : !lines.length ? (
          <div className="empty">
            Nothing on this cost sheet yet. Start with the fabric: how much one garment uses and the price per yard.
            {editor && <> <button className="btn small" onClick={() => setEditing('new')}>Add the first cost</button></>}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="costs">
              <thead><tr><th>Cost</th><th>Qty × price</th><th className="amt">Per garment</th><th className="amt">Run total</th><th>Status</th><th /></tr></thead>
              {COST_CATEGORIES.filter((c) => lines.some((l) => l.category === c)).map((cat) => {
                const ls = lines.filter((l) => l.category === cat);
                const g = groupOf(cat);
                return (
                  <tbody key={cat}>
                    <tr className="cat-row"><th colSpan={3}><i className="sw" style={{ background: g.colour }} />{cat}</th><th className="amt">{fmt(ls.reduce((n, l) => n + l.totalCadCents, 0))}</th><th colSpan={2} /></tr>
                    {ls.map((l) => {
                      const q = num(l.quantity); const p = num(l.unitPriceCents); const w = num(l.wastePct);
                      const per = Math.round(l.totalCadCents / run.units);
                      return (
                        <tr key={l.id}>
                          <td>
                            {editor ? <button className="linkish" onClick={() => setEditing(l)}>{l.description || cat}</button> : (l.description || cat)}
                            <div className="sub">{[l.supplierName, dayLabelY(l.date)].filter(Boolean).join(' · ')}</div>
                          </td>
                          <td className="sub">
                            {q} {l.unit} × {fmtCur(p, l.currency)}{w ? ` +${w}% waste` : ''}{l.basis === 'UNIT' ? ` × ${run.units}` : ''}
                            {l.currency === 'USD' && <div>{fmtCur(l.totalCents, 'USD')} at {num(l.fxRate).toFixed(4)}</div>}
                          </td>
                          <td className="amt">{fmt(per)}</td>
                          <td className="amt">{fmt(l.totalCadCents)}</td>
                          <td>
                            <span className={`pill ${l.stage === 'ESTIMATE' ? 'warn' : ''}`}>{l.stage === 'ESTIMATE' ? 'Estimate' : 'Actual'}</span>
                            {l.txnId && <span className="pill good" title="Recorded as an expense in the books">In books</span>}
                          </td>
                          <td className="actions">
                            {editor && l.stage === 'ACTUAL' && !l.txnId && <button className="btn small" disabled={busy === l.id} onClick={() => record(l)}>Record in books</button>}
                            {editor && l.txnId && l.txnAmountCents !== l.totalCadCents && <button className="btn small" disabled={busy === l.id} onClick={() => record(l)}>Update books</button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
              <tfoot><tr><th colSpan={2}>Landed cost</th><th className="amt">{fmt(Math.round(s.perMade))}</th><th className="amt">{fmt(s.total)}</th><th colSpan={2} /></tr></tfoot>
            </table>
          </div>
        )}
      </section>

      {editing && <CostLineModal run={run} line={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </>
  );
}

function PricingPanel({ run, perUnit, editor, onSaved, retail, wholesale, target }: {
  run: Run; perUnit: number; editor: boolean; onSaved: () => Promise<void>; target: number;
  retail: ReturnType<typeof pricing>; wholesale: ReturnType<typeof pricing>;
}) {
  const toast = useToast();
  const [sellable, setSellable] = useState(String(run.sellableUnits || run.units));
  const [retailP, setRetailP] = useState(centsInput(run.retailPriceCents));
  const [wholesaleP, setWholesaleP] = useState(centsInput(run.wholesalePriceCents));
  const [tgt, setTgt] = useState(String(num(run.targetMarginPct)));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setSellable(String(run.sellableUnits || run.units)); setRetailP(centsInput(run.retailPriceCents));
    setWholesaleP(centsInput(run.wholesalePriceCents)); setTgt(String(num(run.targetMarginPct)));
  }, [run]);

  const save = async () => {
    const su = parseInt(sellable, 10);
    const t = parseFloat(tgt);
    const r = retailP.trim() ? toCents(retailP) : null;
    const w = wholesaleP.trim() ? toCents(wholesaleP) : null;
    if (!(su > 0)) return toast('Sellable units should be at least 1.');
    if (!(t >= 0 && t < 95)) return toast('Target margin should be between 0 and 95%.');
    if ((r !== null && !Number.isFinite(r)) || (w !== null && !Number.isFinite(w))) return toast('Check the prices.');
    setSaving(true);
    try {
      await api(`/runs/${run.id}/costing`, { method: 'PUT', body: { sellableUnits: su === run.units ? null : su, retailPriceCents: r, wholesalePriceCents: w, targetMarginPct: t } });
      await onSaved();
      toast('Pricing saved');
    } catch (e: any) { toast(e.message); } finally { setSaving(false); }
  };

  return (
    <section className="panel">
      <div className="panel-h"><div><h2>Units and pricing</h2><p>Gross margin = (price − landed cost) ÷ price.</p></div></div>
      <div className="pricing-form">
        <label>Sellable units<input inputMode="numeric" value={sellable} onChange={(e) => setSellable(e.target.value.replace(/\D/g, ''))} disabled={!editor} title="Units you can sell after seconds, samples kept and QC rejects" /><small>of {run.units} made</small></label>
        <label>Retail price (CAD)<input inputMode="decimal" value={retailP} onChange={(e) => setRetailP(e.target.value)} disabled={!editor} placeholder="0.00" /></label>
        <label>Wholesale price (CAD)<input inputMode="decimal" value={wholesaleP} onChange={(e) => setWholesaleP(e.target.value)} disabled={!editor} placeholder="Optional" /></label>
        <label>Target margin %<input inputMode="decimal" value={tgt} onChange={(e) => setTgt(e.target.value)} disabled={!editor} /></label>
      </div>
      {editor && <div className="row"><button className="btn small pricing-save" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></div>}
      <div className="kv pricing-kv">
        <div><span>Landed cost per unit</span><b>{fmt(Math.round(perUnit))}</b></div>
        <div><span>Lowest price for {Math.round(target * 100)}% margin</span><b>{perUnit ? fmt(retail.floor || 0) : '—'}</b></div>
        <div><span>Retail margin · markup</span><b className={retail.margin != null && retail.margin < target ? 'neg' : ''}>{pct(retail.margin)}{retail.multiple ? ` · ${retail.multiple.toFixed(1)}×` : ''}</b></div>
        <div><span>Wholesale margin · markup</span><b>{pct(wholesale.margin)}{wholesale.multiple ? ` · ${wholesale.multiple.toFixed(1)}×` : ''}</b></div>
      </div>
      {perUnit > 0 && run.retailPriceCents != null && retail.floor != null && run.retailPriceCents < retail.floor && (
        <p className="hint neg">At {fmt(run.retailPriceCents)} you’re below the {fmt(retail.floor)} needed for a {Math.round(target * 100)}% margin. Either the price goes up or the cost per unit comes down.</p>
      )}
      <p className="hint">Keystone (2× cost) would be {perUnit ? fmt(Math.round(retail.keystone)) : '—'}, a 50% margin. Most direct-to-customer apparel brands aim for 60–70% to cover returns, marketing and shipping.</p>
    </section>
  );
}
