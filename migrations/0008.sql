ALTER TABLE ledger ADD COLUMN archived_order_id TEXT;

CREATE TABLE purged_order_keys (
  kind TEXT NOT NULL,
  reference TEXT NOT NULL,
  PRIMARY KEY(kind, reference)
);

CREATE TRIGGER prevent_purged_order_reuse BEFORE INSERT ON orders
WHEN EXISTS(SELECT 1 FROM purged_order_keys WHERE kind='order' AND reference=NEW.id)
BEGIN
  SELECT RAISE(ABORT,'order reference already processed');
END;

CREATE TRIGGER prevent_purged_receipt_reuse BEFORE INSERT ON receipts
WHEN EXISTS(SELECT 1 FROM purged_order_keys WHERE kind='payment:'||NEW.provider AND reference=NEW.tx)
BEGIN
  SELECT RAISE(ABORT,'payment reference already processed');
END;

CREATE TRIGGER prevent_purged_refund_reuse BEFORE INSERT ON refunds
WHEN EXISTS(SELECT 1 FROM purged_order_keys WHERE kind='refund' AND reference=NEW.reference)
BEGIN
  SELECT RAISE(ABORT,'refund reference already processed');
END;

CREATE TRIGGER purge_closed_order_records BEFORE DELETE ON orders BEGIN
  INSERT OR IGNORE INTO purged_order_keys VALUES('order',OLD.id);
  INSERT OR IGNORE INTO purged_order_keys
    SELECT 'payment:'||provider,tx FROM receipts WHERE order_id=OLD.id;
  INSERT OR IGNORE INTO purged_order_keys
    SELECT 'refund',reference FROM refunds WHERE order_id=OLD.id;
  UPDATE inventory SET order_id=NULL,customer_id=NULL WHERE order_id=OLD.id;
  UPDATE ledger SET archived_order_id=OLD.id,order_id=NULL WHERE order_id=OLD.id;
  DELETE FROM receipts WHERE order_id=OLD.id;
  DELETE FROM refunds WHERE order_id=OLD.id;
END;
