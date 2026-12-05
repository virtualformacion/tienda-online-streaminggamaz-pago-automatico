ALTER TABLE orders ADD COLUMN binance_amount INTEGER CHECK(binance_amount IS NULL OR binance_amount>0);
ALTER TABLE orders ADD COLUMN binance_uid TEXT;
ALTER TABLE orders ADD COLUMN binance_tx TEXT;
