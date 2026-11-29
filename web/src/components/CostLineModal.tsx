import { useEffect, useState } from 'react';
import Modal from './Modal';
import { SupplierSelect } from './SupplierFields';
import { api } from '../lib/api';
import { useToast } from '../lib/store';
import { fmt, fmtCur, today } from '../lib/format';
import { COST_CATEGORIES, DEFAULT_UNIT, DEFAULT_WASTE, lineTotal, num } from '../lib/costing';
import type { CostLine, Run } from '../lib/types';

type Props = { run: Run; line?: CostLine | null; onClose: () => void; onSaved: () => void };

const UNITS = ['yd', 'm', 'pc', 'pair', 'set', 'hr', 'kg', 'lot'];
// Up to 4 decimal places so per-piece trims like $0.636 keep their precision.
const priceToCents = (v: string) => {
  const n = parseFloat(v.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 10000) / 100 : NaN;
};
const centsToPrice = (c: string | number | null | undefined) => (c == null || c === '' ? '' : String(Number(c) / 100));

export default function CostLineModal({ run, line, onClose, onSaved }: Props) {
  const toast = useToast();
  const [category, setCategory] = useState(line?.category || 'Fabric');
  const [description, setDescription] = useState(line?.description || '');
  const [supplierId, setSupplierId] = useState(line?.supplierId || run.supplierId || '');
  const [basis, setBasis] = useState<'RUN' | 'UNIT'>(line?.basis || 'UNIT');
  const [quantity, setQuantity] = useState(line ? String(num(line.quantity)) : '1');
  const [unit, setUnit] = useState(line?.unit ?? DEFAULT_UNIT.Fabric);
  const [price, setPrice] = useState(centsToPrice(line?.unitPriceCents));
  const [currency, setCurrency] = useState<'CAD' | 'USD'>(line?.currency || 'CAD');
  const [waste, setWaste] = useState(line ? String(num(line.wastePct)) : String(DEFAULT_WASTE.Fabric));
  const [stage, setStage] = useState<'ESTIMATE' | 'ACTUAL'>(line?.stage || 'ACTUAL');
  const [date, setDate] = useState(line?.date || today());
  const [notes, setNotes] = useState(line?.notes || '');
  const [record, setRecord] = useState(false);
  const [rate, setRate] = useState<number | null>(line?.fxRate ? num(line.fxRate) : null);
  const inBooks = !!line?.txnId;

  // Suggest a unit and waste allowance when the category changes on a new line.
  const pickCategory = (c: string) => {
    setCategory(c);
    if (!line) {
      setUnit(DEFAULT_UNIT[c] ?? '');
      setWaste(String(DEFAULT_WASTE[c] ?? 0));
      if (['Samples & development', 'Freight & shipping', 'Duties, taxes & brokerage', 'Quality control'].includes(c)) setBasis('RUN');
    }
  };

  useEffect(() => {
    if (currency !== 'USD') { setRate(null); return; }
    let live = true;
    api<{ rate: number }>(`/fx?currency=USD&date=${date || today()}&amountCents=100`).then((r) => live && setRate(r.rate)).catch(() => {});
    return () => { live = false; };
  }, [currency, date]);

  const q = parseFloat(quantity) || 0;
  const p = priceToCents(price);
  const w = parseFloat(waste) || 0;
  const total = Number.isFinite(p) ? lineTotal({ quantity: q, unitPriceCents: p, wastePct: w, basis }, run.units) : 0;
  const totalCad = currency === 'USD' && rate ? Math.round(total * rate) : total;
  const perGarment = basis === 'UNIT' ? (Number.isFinite(p) ? q * p * (1 + w / 100) : 0) : run.units ? total / run.units : 0;

  const save = async () => {
    if (!(q > 0)) throw new Error('Quantity should be more than 0.');
    if (!Number.isFinite(p) || p < 0) throw new Error('Enter a price, even if it’s 0.');
    if (w < 0 || w > 100) throw new Error('Waste should be between 0 and 100%.');
    const body = {
      category, description: description.trim(), supplierId: supplierId || null, basis, quantity: q, unit: unit.trim(), unitPriceCents: p,
      currency, wastePct: w, stage, date, notes, recordInBooks: !inBooks && stage === 'ACTUAL' && record,
    };
    if (line) await api(`/costs/${line.id}`, { method: 'PATCH', body });
    else await api(`/runs/${run.id}/costs`, { body });
    onSaved();
    toast(line ? (inBooks ? 'Cost updated, and the expense in the books too' : 'Cost updated') : body.recordInBooks ? 'Cost added and recorded in the books' : 'Cost added');
  };
  const remove = async () => {
    if (!line) return;
    const books = inBooks && confirm('This cost is also an expense in the books. Delete that expense too?\n\nOK deletes both. Cancel keeps the expense and only removes it from the cost sheet.');
    await api(`/costs/${line.id}${books ? '?books=1' : ''}`, { method: 'DELETE' });
    onSaved();
    toast(books ? 'Removed from the cost sheet and the books' : 'Removed from the cost sheet');
  };

  return (
    <Modal title={line ? 'Edit cost' : `Add a cost to ${run.name}`} onClose={onClose} onSubmit={save} onDelete={line ? remove : undefined} deleteLabel="Remove" submitLabel={line ? 'Save' : 'Add cost'} wide>
      <label>What is it<select id="c-cat" value={category} onChange={(e) => pickCategory(e.target.value)}>
        {COST_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
      </select></label>
      <label>Description<input id="c-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300}
        placeholder={({ Fabric: 'e.g. 12oz rigid denim', 'Trims & hardware': 'e.g. Shank buttons, rivets, zip', 'Cut & sew': 'e.g. CMT per jacket' } as Record<string, string>)[category] || 'What it’s for'} /></label>

      <div className="field full">
        <span>How it’s charged</span>
        <div className="toggle" role="radiogroup" aria-label="How it's charged">
          <button type="button" role="radio" aria-checked={basis === 'UNIT'} className={basis === 'UNIT' ? 'on' : ''} onClick={() => setBasis('UNIT')}>Per garment</button>
          <button type="button" role="radio" aria-checked={basis === 'RUN'} className={basis === 'RUN' ? 'on' : ''} onClick={() => setBasis('RUN')}>For the whole run</button>
        </div>
        <span className="hint">{basis === 'UNIT'
          ? `Enter what one garment uses (e.g. 2.2 yd of fabric, 6 buttons). It’s multiplied by the ${run.units} units in this run.`
          : 'Enter the total for the run, like a bulk fabric order, a sample fee or a shipping bill.'}</span>
      </div>

      <div className="full cost-calc">
        <label>Quantity{basis === 'UNIT' ? ' per garment' : ''}<input id="c-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label>
        <label>Unit<input id="c-unit" list="c-units" value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={20} placeholder="yd, pc…" /></label>
        <datalist id="c-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
        <label>Price per {unit || 'unit'}<input id="c-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
        <div className="field">
          <span>Currency</span>
          <div className="toggle" role="radiogroup" aria-label="Currency">
            {(['CAD', 'USD'] as const).map((c) => <button type="button" key={c} role="radio" aria-checked={currency === c} className={currency === c ? 'on' : ''} onClick={() => setCurrency(c)}>{c}</button>)}
          </div>
        </div>
        <label>Waste %<input id="c-waste" inputMode="decimal" value={waste} onChange={(e) => setWaste(e.target.value)} title="Extra to cover cutting loss, shrinkage and spares" /></label>
      </div>

      <div className="full cost-preview" aria-live="polite">
        <div><span>Line total</span><b>{fmtCur(total, currency)}</b>{currency === 'USD' && <small>{rate ? `≈ ${fmt(totalCad)} CAD at ${rate.toFixed(4)}` : 'CAD worked out when saved'}</small>}</div>
        <div><span>Per garment</span><b>{fmt(Math.round(currency === 'USD' && rate ? perGarment * rate : perGarment))}</b><small>across {run.units} made</small></div>
        <div className="formula">{basis === 'UNIT' ? `${q || 0} ${unit} × ${fmtCur(Number.isFinite(p) ? p : 0, currency)}${w ? ` × ${(1 + w / 100).toFixed(2)} waste` : ''} × ${run.units} garments` : `${q || 0} ${unit} × ${fmtCur(Number.isFinite(p) ? p : 0, currency)}${w ? ` × ${(1 + w / 100).toFixed(2)} waste` : ''}`}</div>
      </div>

      <div className="field">
        <span>Is this cost confirmed?</span>
        <div className="toggle" role="radiogroup" aria-label="Estimate or actual">
          <button type="button" role="radio" aria-checked={stage === 'ACTUAL'} className={stage === 'ACTUAL' ? 'on' : ''} onClick={() => setStage('ACTUAL')}>Actual</button>
          <button type="button" role="radio" aria-checked={stage === 'ESTIMATE'} className={stage === 'ESTIMATE' ? 'on' : ''} disabled={inBooks} onClick={() => setStage('ESTIMATE')}>Estimate</button>
        </div>
      </div>
      <label>Date<input id="c-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <SupplierSelect id="c-supplier" value={supplierId} onChange={(id) => setSupplierId(id)} />
      <label className="full">Notes<textarea id="c-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} placeholder="Quote reference, colourway, where the figure came from…" /></label>

      {inBooks ? (
        <p className="hint full">This cost is also an expense in the books. Saving updates that expense to match.</p>
      ) : stage === 'ACTUAL' ? (
        <label className="check full"><input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /> Also record it as an expense in the books (tagged to this run{supplierId ? ' and supplier' : ''})</label>
      ) : (
        <p className="hint full">Estimates stay on the cost sheet only. Switch to Actual once you have the real figure to record it in the books.</p>
      )}
    </Modal>
  );
}
