-- 2027 drops: what has to be ready for each launch, the marketing around it, and a feed
-- of updates (supplier check-ins, status changes) for the dashboard and weekly digest.

CREATE TABLE drops (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  launch_date  text,                                   -- YYYY-MM-DD, null while undecided
  status       text NOT NULL DEFAULT 'Planning' CHECK (status IN ('Planning', 'In progress', 'Launched', 'Cancelled')),
  goal         text NOT NULL DEFAULT '',               -- what this drop is meant to achieve
  notes        text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE launch_items (
  id            text PRIMARY KEY,
  drop_id       text NOT NULL REFERENCES drops(id) ON DELETE CASCADE,
  title         text NOT NULL,
  kind          text NOT NULL DEFAULT 'Product' CHECK (kind IN ('Product', 'Trims & packaging', 'Content & shoot', 'Website & shop', 'Operations', 'Other')),
  status        text NOT NULL DEFAULT 'Not started' CHECK (status IN ('Not started', 'In progress', 'Waiting', 'Blocked', 'Done')),
  owner_id      text REFERENCES users(id) ON DELETE SET NULL,
  due_date      text,
  waiting_on    text NOT NULL DEFAULT '',              -- who or what it's waiting on
  run_id        text REFERENCES production_runs(id) ON DELETE SET NULL,
  supplier_id   text REFERENCES suppliers(id) ON DELETE SET NULL,
  notes         text NOT NULL DEFAULT '',
  done_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX launch_items_drop_idx ON launch_items(drop_id, due_date);

CREATE TABLE marketing_steps (
  id            text PRIMARY KEY,
  drop_id       text REFERENCES drops(id) ON DELETE SET NULL,
  title         text NOT NULL,
  purpose       text NOT NULL DEFAULT 'Awareness' CHECK (purpose IN ('Awareness', 'Desire', 'Product education', 'Social proof', 'Community', 'Conversion', 'Retention')),
  why           text NOT NULL DEFAULT '',              -- the reason for this step, in the team's words
  channel       text NOT NULL DEFAULT 'Instagram',
  format        text NOT NULL DEFAULT 'Post',
  status        text NOT NULL DEFAULT 'Planned' CHECK (status IN ('Idea', 'Planned', 'In production', 'Scheduled', 'Live', 'Done', 'Cancelled')),
  owner_id      text REFERENCES users(id) ON DELETE SET NULL,
  due_date      text,                                  -- when it goes out
  spend_cents   bigint NOT NULL DEFAULT 0 CHECK (spend_cents >= 0),
  reach         integer CHECK (reach IS NULL OR reach >= 0),
  clicks        integer CHECK (clicks IS NULL OR clicks >= 0),
  orders        integer CHECK (orders IS NULL OR orders >= 0),
  revenue_cents bigint CHECK (revenue_cents IS NULL OR revenue_cents >= 0),
  link          text NOT NULL DEFAULT '',
  notes         text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_steps_due_idx ON marketing_steps(due_date);

CREATE TABLE updates (
  id           text PRIMARY KEY,
  source       text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'supplier-chat', 'system')),
  summary      text NOT NULL,
  detail       text NOT NULL DEFAULT '',
  supplier_id  text REFERENCES suppliers(id) ON DELETE SET NULL,
  run_id       text REFERENCES production_runs(id) ON DELETE SET NULL,
  drop_id      text REFERENCES drops(id) ON DELETE SET NULL,
  action_needed text NOT NULL DEFAULT '',              -- what someone has to do about it, if anything
  resolved     boolean NOT NULL DEFAULT false,
  happened_on  text NOT NULL,                          -- YYYY-MM-DD
  created_by_id text REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX updates_recent_idx ON updates(happened_on DESC, created_at DESC);

-- Weekly digest bookkeeping
CREATE TABLE digest_log (
  week        text PRIMARY KEY,                        -- Monday's date
  sent_at     timestamptz NOT NULL DEFAULT now(),
  recipients  integer NOT NULL DEFAULT 0
);
