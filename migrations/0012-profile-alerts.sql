CREATE TABLE netflix_profile_alert_uses (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  inventory_id TEXT NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(state IN ('available','disabled','used','reading')),
  claim TEXT,
  until INTEGER,
  PRIMARY KEY(order_id,inventory_id)
);
