// Cost sheet maths for the browser. Keep in step with server/src/costing.js.
import type { CostLine } from './types';

export const COST_CATEGORIES = [
  'Fabric', 'Trims & hardware', 'Cut & sew', 'Washing & finishing', 'Print & embroidery',
  'Samples & development', 'Labels & packaging', 'Freight & shipping', 'Duties, taxes & brokerage', 'Quality control', 'Other',
];

/** Cost groups for the breakdown: what it's made of, making it, getting it right, getting it here. */
export const GROUPS: { key: string; label: string; colour: string; cats: string[] }[] = [
  { key: 'materials', label: 'Materials', colour: '#121212', cats: ['Fabric', 'Trims & hardware'] },
  { key: 'making', label: 'Making', colour: '#EB7816', cats: ['Cut & sew', 'Washing & finishing', 'Print & embroidery'] },
  { key: 'dev', label: 'Samples & QC', colour: '#8A8A93', cats: ['Samples & development', 'Quality control'] },
  { key: 'pack', label: 'Labels & packaging', colour: '#B85C2E', cats: ['Labels & packaging'] },
  { key: 'landed', label: 'Freight & duties', colour: '#4A4A52', cats: ['Freight & shipping', 'Duties, taxes & brokerage'] },
  { key: 'other', label: 'Other', colour: '#C9C9CF', cats: ['Other'] },
];
export const groupOf = (cat: string) => GROUPS.find((g) => g.cats.includes(cat)) || GROUPS[GROUPS.length - 1];

/** Typical waste allowance to suggest when a category is picked. */
export const DEFAULT_WASTE: Record<string, number> = { Fabric: 5, 'Trims & hardware': 2 };
/** Default unit label per category. */
export const DEFAULT_UNIT: Record<string, string> = { Fabric: 'yd', 'Trims & hardware': 'pc', 'Cut & sew': 'pc', 'Labels & packaging': 'pc' };

export function lineTotal(l: { quantity: number; unitPriceCents: number; wastePct: number; basis: 'RUN' | 'UNIT' }, runUnits: number) {
  return Math.round(l.quantity * l.unitPriceCents * (1 + l.wastePct / 100) * (l.basis === 'UNIT' ? runUnits : 1));
}

export type Pricing = { cost: number; price: number | null; target: number };
/** Gross margin % = (price - cost) / price; markup = price / cost; floor = cost / (1 - target). */
export function pricing({ cost, price, target }: Pricing) {
  const margin = price && price > 0 ? (price - cost) / price : null;
  const multiple = price && cost > 0 ? price / cost : null;
  const floor = target < 1 ? Math.round(cost / (1 - target)) : null;
  return { margin, multiple, floor, keystone: cost * 2 };
}

export function summarise(lines: CostLine[], units: number, sellable: number) {
  const total = lines.reduce((n, l) => n + l.totalCadCents, 0);
  const estimate = lines.filter((l) => l.stage === 'ESTIMATE').reduce((n, l) => n + l.totalCadCents, 0);
  const inBooks = lines.filter((l) => l.txnId).reduce((n, l) => n + l.totalCadCents, 0);
  const groups = GROUPS.map((g) => {
    const cents = lines.filter((l) => g.cats.includes(l.category)).reduce((n, l) => n + l.totalCadCents, 0);
    return { ...g, cents, perUnit: sellable ? cents / sellable : 0, share: total ? cents / total : 0 };
  }).filter((g) => g.cents > 0);
  return { total, estimate, inBooks, groups, perUnit: sellable ? total / sellable : 0, perMade: units ? total / units : 0 };
}
export const num = (v: string | number | null | undefined) => (v == null || v === '' ? 0 : Number(v));
