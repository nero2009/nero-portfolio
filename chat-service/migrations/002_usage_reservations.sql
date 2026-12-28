CREATE TABLE IF NOT EXISTS usage_reservations (
  id            text PRIMARY KEY,
  day           date NOT NULL,
  est_cost_usd  numeric(12,8) NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS usage_reservations_day_idx
  ON usage_reservations (day);

CREATE INDEX IF NOT EXISTS usage_reservations_created_at_idx
  ON usage_reservations (created_at);
