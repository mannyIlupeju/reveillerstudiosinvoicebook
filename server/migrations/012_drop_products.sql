-- Products in a drop, tracked through production stages. Stages move automatically from CRM data
-- (runs, payments, Shopify, marketing); a row in product_stages overrides a stage by hand.

CREATE TABLE drop_products (
  id                 text PRIMARY KEY,
  drop_id            text NOT NULL REFERENCES drops(id) ON DELETE CASCADE,
  name               text NOT NULL,
  kind               text NOT NULL DEFAULT 'Garment' CHECK (kind IN ('Garment', 'Accessory', 'Labels & trims')),
  shopify_product_id text,                 -- links "Live on Shopify"
  notes              text NOT NULL DEFAULT '',
  sort               integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX drop_products_drop_idx ON drop_products(drop_id, sort);

CREATE TABLE product_stages (
  product_id  text NOT NULL REFERENCES drop_products(id) ON DELETE CASCADE,
  stage       text NOT NULL,
  state       text NOT NULL DEFAULT 'auto' CHECK (state IN ('auto', 'done', 'not')),
  done_on     text,                        -- YYYY-MM-DD, for stages ticked by hand
  target_date text,                        -- overrides the date counted back from launch
  note        text NOT NULL DEFAULT '',
  PRIMARY KEY (product_id, stage)
);

-- A run belongs to one product, as its sample or its bulk order.
ALTER TABLE production_runs
  ADD COLUMN product_id text REFERENCES drop_products(id) ON DELETE SET NULL,
  ADD COLUMN run_role   text CHECK (run_role IN ('SAMPLE', 'BULK'));

-- A marketing step can be about one product.
ALTER TABLE marketing_steps ADD COLUMN product_id text REFERENCES drop_products(id) ON DELETE SET NULL;
