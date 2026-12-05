ALTER TABLE orders ADD COLUMN zeno_order INTEGER NOT NULL DEFAULT 0 CHECK(zeno_order IN (0,1));
ALTER TABLE orders ADD COLUMN zeno_checkout_id TEXT;
CREATE UNIQUE INDEX order_zeno_checkout_id ON orders(zeno_checkout_id);
