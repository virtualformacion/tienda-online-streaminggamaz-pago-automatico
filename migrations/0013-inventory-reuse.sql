CREATE TABLE expired_sale_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  inventory_id TEXT NOT NULL,
  name TEXT NOT NULL,
  profile TEXT,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(order_id, inventory_id)
);

DROP TRIGGER inventory_update_guard;
CREATE TRIGGER inventory_update_guard BEFORE UPDATE ON inventory BEGIN
  SELECT CASE WHEN NEW.account_id!=OLD.account_id OR NEW.profile_id IS NOT OLD.profile_id
    THEN RAISE(ABORT,'immutable inventory identity') END;
  SELECT CASE WHEN OLD.state='sold' AND NEW.state!='sold' AND NOT (
    NEW.state='available' AND NEW.order_id IS NULL AND NEW.customer_id IS NULL
    AND NEW.sold_at IS NULL AND NEW.expires_at IS NULL AND NEW.cart_days IS NULL
    AND EXISTS(SELECT 1 FROM products WHERE id=OLD.product_id AND kind IN ('full','profile'))
    AND (EXISTS(SELECT 1 FROM orders WHERE id=OLD.order_id AND state='refunded')
      OR (NEW.retired=1 AND OLD.expires_at<=datetime('now') AND
        (OLD.order_id IS NULL OR EXISTS(SELECT 1 FROM expired_sale_items
          WHERE order_id=OLD.order_id AND inventory_id=OLD.id))))
  ) THEN RAISE(ABORT,'sold inventory immutable') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory i WHERE i.id!=NEW.id
    AND i.account_id=NEW.account_id AND (i.profile_id IS NULL OR NEW.profile_id IS NULL)
    AND i.state!='available' AND NEW.state!='available')
    THEN RAISE(ABORT,'account conflict') END;
END;

CREATE TRIGGER prevent_consumed_inventory_reuse BEFORE INSERT ON inventory
WHEN EXISTS(SELECT 1 FROM purged_order_keys WHERE kind='consumed-stock' AND reference=NEW.account_id)
BEGIN
  SELECT RAISE(ABORT,'consumed inventory cannot be reused');
END;

DROP TRIGGER purge_closed_order_records;
CREATE TRIGGER purge_closed_order_records BEFORE DELETE ON orders BEGIN
  INSERT OR IGNORE INTO purged_order_keys VALUES('order',OLD.id);
  INSERT OR IGNORE INTO purged_order_keys
    SELECT 'payment:'||provider,tx FROM receipts WHERE order_id=OLD.id;
  INSERT OR IGNORE INTO purged_order_keys
    SELECT 'refund',reference FROM refunds WHERE order_id=OLD.id;

  UPDATE inventory SET state='available',order_id=NULL,customer_id=NULL,
    sold_at=NULL,expires_at=NULL,cart_days=NULL
  WHERE order_id=OLD.id AND state='sold' AND OLD.state='refunded'
    AND product_id IN(SELECT id FROM products WHERE kind IN ('full','profile'));

  INSERT OR IGNORE INTO purged_order_keys
    SELECT 'consumed-stock',i.account_id FROM inventory i JOIN products p ON p.id=i.product_id
    WHERE i.order_id=OLD.id AND i.state='sold' AND p.kind='other';
  DELETE FROM inventory WHERE order_id=OLD.id AND state='sold';
  DELETE FROM ledger WHERE order_id=OLD.id OR archived_order_id=OLD.id OR reason='devolución '||OLD.id;
  DELETE FROM audit WHERE action='refund.record' AND subject=OLD.id;
  DELETE FROM receipts WHERE order_id=OLD.id;
  DELETE FROM refunds WHERE order_id=OLD.id;
END;

-- Remove purchase ledger rows left detached by the previous retention policy.
DELETE FROM ledger WHERE archived_order_id IS NOT NULL;
DELETE FROM ledger WHERE substr(reason,1,11)='devolución '
  AND NOT EXISTS(SELECT 1 FROM orders WHERE id=substr(ledger.reason,12));
DELETE FROM audit WHERE action='refund.record'
  AND NOT EXISTS(SELECT 1 FROM orders WHERE id=audit.subject);
