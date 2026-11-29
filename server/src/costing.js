// Cost sheet maths, shared by the routes. Keep in step with web/src/lib/costing.ts.

export const COST_CATEGORIES = [
  'Fabric', 'Trims & hardware', 'Cut & sew', 'Washing & finishing', 'Print & embroidery',
  'Samples & development', 'Labels & packaging', 'Freight & shipping', 'Duties, taxes & brokerage', 'Quality control', 'Other',
];

// Where each cost lands in the books when it's recorded as an expense, and back again on import.
export const BOOKS_CATEGORY = {
  Fabric: 'Blanks & Materials', 'Trims & hardware': 'Blanks & Materials',
  'Cut & sew': 'Production & Manufacturing', 'Washing & finishing': 'Production & Manufacturing',
  'Print & embroidery': 'Production & Manufacturing', 'Quality control': 'Production & Manufacturing',
  'Samples & development': 'Samples & Development',
  'Labels & packaging': 'Packaging & Shipping', 'Freight & shipping': 'Packaging & Shipping', 'Duties, taxes & brokerage': 'Packaging & Shipping',
  Other: 'Production & Manufacturing',
};
export const FROM_BOOKS = {
  'Blanks & Materials': 'Fabric', 'Production & Manufacturing': 'Cut & sew',
  'Samples & Development': 'Samples & development', 'Packaging & Shipping': 'Freight & shipping',
};

/** SQL for a line's total in its own currency and in CAD. `c` is the run_costs alias, `r` the production_runs alias. */
export const LINE_TOTAL_SQL = (c = 'c', r = 'r') =>
  `round(${c}.quantity * ${c}.unit_price_cents * (1 + ${c}.waste_pct / 100) * (CASE WHEN ${c}.basis = 'UNIT' THEN ${r}.units ELSE 1 END))::bigint`;
export const LINE_CAD_SQL = (c = 'c', r = 'r') =>
  `round(${c}.quantity * ${c}.unit_price_cents * (1 + ${c}.waste_pct / 100) * (CASE WHEN ${c}.basis = 'UNIT' THEN ${r}.units ELSE 1 END) * COALESCE(${c}.fx_rate, 1))::bigint`;

export function lineTotals(line, runUnits) {
  const mult = line.basis === 'UNIT' ? runUnits : 1;
  const total = Math.round(Number(line.quantity) * Number(line.unitPriceCents) * (1 + Number(line.wastePct) / 100) * mult);
  const cad = Math.round(Number(line.quantity) * Number(line.unitPriceCents) * (1 + Number(line.wastePct) / 100) * mult * (line.fxRate ? Number(line.fxRate) : 1));
  return { totalCents: total, totalCadCents: cad };
}
