-- Cost sheet for a production run: every cost of making it, line by line, rolled up to a
-- landed cost per sellable unit. Line totals are derived (quantity x price x waste, times the
-- run's units for per-garment lines), so they follow changes to the run's unit count.
ALTER TABLE production_runs ADD COLUMN sellable_units integer CHECK (sellable_units IS NULL OR sellable_units > 0);
ALTER TABLE production_runs ADD COLUMN target_margin_pct numeric(5,2) NOT NULL DEFAULT 65 CHECK (target_margin_pct >= 0 AND target_margin_pct < 100);

CREATE TABLE run_costs (
  id               text PRIMARY KEY,
  run_id           text NOT NULL REFERENCES production_runs(id) ON DELETE CASCADE,
  category         text NOT NULL,
  description      text NOT NULL DEFAULT '',
  supplier_id      text REFERENCES suppliers(id) ON DELETE SET NULL,
  basis            text NOT NULL DEFAULT 'RUN' CHECK (basis IN ('RUN', 'UNIT')),   -- whole run, or per garment
  quantity         numeric(14,4) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit             text NOT NULL DEFAULT '',                                      -- yd, m, pc, hr…
  unit_price_cents numeric(16,4) NOT NULL CHECK (unit_price_cents >= 0),        -- in the line's currency; fractions allowed (a $0.636 patch)
  currency         text NOT NULL DEFAULT 'CAD' CHECK (currency IN ('CAD', 'USD')),
  waste_pct        numeric(5,2) NOT NULL DEFAULT 0 CHECK (waste_pct >= 0 AND waste_pct <= 100),
  fx_rate          numeric(12,6),                                                 -- USD lines: Bank of Canada rate on the line's date
  stage            text NOT NULL DEFAULT 'ACTUAL' CHECK (stage IN ('ESTIMATE', 'ACTUAL')),
  date             text NOT NULL,
  txn_id           text UNIQUE REFERENCES transactions(id) ON DELETE SET NULL,     -- set when this cost is in the books
  notes            text NOT NULL DEFAULT '',
  created_by_id    text REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX run_costs_run_idx ON run_costs(run_id, created_at);
