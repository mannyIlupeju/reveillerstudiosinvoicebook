-- Team tasks with assignees and comments, plus notifications (in-app, email, phone push).

CREATE TABLE tasks (
  id            text PRIMARY KEY,
  title         text NOT NULL,
  description   text NOT NULL DEFAULT '',
  category      text NOT NULL DEFAULT 'Operations' CHECK (category IN ('Product development', 'Marketing & content', 'Operations', 'Finance', 'Suppliers', 'Other')),
  status        text NOT NULL DEFAULT 'To do' CHECK (status IN ('To do', 'In progress', 'Waiting', 'Done')),
  priority      text NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Low', 'Normal', 'High')),
  assignee_id   text REFERENCES users(id) ON DELETE SET NULL,
  created_by_id text REFERENCES users(id) ON DELETE SET NULL,
  due_date      text,                                    -- YYYY-MM-DD
  focus_date    text,                                    -- the day the assignee pinned it to "Today's focus"
  drop_id       text REFERENCES drops(id) ON DELETE SET NULL,
  run_id        text REFERENCES production_runs(id) ON DELETE SET NULL,
  supplier_id   text REFERENCES suppliers(id) ON DELETE SET NULL,
  done_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_assignee_idx ON tasks(assignee_id, status);
CREATE INDEX tasks_due_idx ON tasks(due_date) WHERE status <> 'Done';

CREATE TABLE task_comments (
  id         text PRIMARY KEY,
  task_id    text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id  text REFERENCES users(id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_comments_task_idx ON task_comments(task_id, created_at);

CREATE TABLE notifications (
  id          text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,                             -- assigned, mention, comment, due, overdue, done
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  link        text NOT NULL DEFAULT '/',
  actor_id    text REFERENCES users(id) ON DELETE SET NULL,
  entity      text,
  entity_id   text,
  dedupe_key  text UNIQUE,                               -- stops the same reminder being sent twice
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE push_subscriptions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  device     text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users
  ADD COLUMN notify_email boolean NOT NULL DEFAULT true,   -- email when assigned or mentioned
  ADD COLUMN notify_push  boolean NOT NULL DEFAULT true,   -- phone/desktop push
  ADD COLUMN notify_daily boolean NOT NULL DEFAULT false;  -- morning email of my tasks
