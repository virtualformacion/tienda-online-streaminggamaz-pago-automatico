ALTER TABLE orders ADD COLUMN cart_lines TEXT;
ALTER TABLE inventory ADD COLUMN cart_days INTEGER;
DROP TRIGGER order_checkout;
DROP TRIGGER order_paid;
DROP TRIGGER order_release;
CREATE TRIGGER order_checkout AFTER INSERT ON orders WHEN NEW.cart_lines IS NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM customers WHERE id=NEW.customer_id AND blocked=0 AND deleted=0) THEN RAISE(ABORT,'customer unavailable') END;
 SELECT CASE WHEN NEW.method!='balance' AND (SELECT count(*) FROM orders WHERE customer_id=NEW.customer_id AND state='pending' AND deadline>unixepoch())>5
 THEN RAISE(ABORT,'too many pending') END;
 UPDATE inventory SET state='reserved',order_id=NEW.id,customer_id=NEW.customer_id
 WHERE id IN (
   SELECT id FROM (
     SELECT id, ROW_NUMBER() OVER(PARTITION BY product_id ORDER BY id) AS seq FROM buyable_inventory
     WHERE product_id IN(SELECT component FROM bundle_lines WHERE bundle=NEW.product_id)
       OR (product_id=NEW.product_id AND NOT EXISTS(SELECT 1 FROM bundle_lines WHERE bundle=NEW.product_id))
   ) WHERE seq<=NEW.quantity
 );
 SELECT CASE WHEN NEW.product_id IS NOT NULL AND (SELECT count(*) FROM inventory WHERE order_id=NEW.id)
 != NEW.quantity * max(1,(SELECT count(*) FROM bundle_lines WHERE bundle=NEW.product_id)) THEN RAISE(ABORT,'insufficient stock') END;
 UPDATE orders SET state='paid',paid_at=unixepoch() WHERE id=NEW.id AND NEW.method='balance';
END;
CREATE TRIGGER order_paid AFTER UPDATE OF state ON orders WHEN NEW.state='paid' AND OLD.state='pending' BEGIN
 SELECT CASE WHEN NEW.method='balance' AND (SELECT balance FROM customers WHERE id=NEW.customer_id)<NEW.cop THEN RAISE(ABORT,'insufficient balance') END;
 UPDATE inventory SET state='sold',sold_at=datetime(NEW.paid_at,'unixepoch'),
 expires_at=datetime(NEW.paid_at,'unixepoch','+'||coalesce(cart_days,NEW.days)||' days') WHERE order_id=NEW.id AND state='reserved';
 UPDATE customers SET balance=balance+CASE WHEN NEW.method='balance' THEN -NEW.cop ELSE NEW.cop END
 WHERE id=NEW.customer_id AND (NEW.product_id IS NULL OR NEW.method='balance');
 INSERT INTO ledger(customer_id,order_id,cop,reason) SELECT NEW.customer_id,NEW.id,
 CASE WHEN NEW.method='balance' THEN -NEW.cop ELSE NEW.cop END,
 CASE WHEN NEW.method='balance' THEN 'compra' ELSE 'recarga' END
 WHERE NEW.product_id IS NULL OR NEW.method='balance';
END;
CREATE TRIGGER order_release AFTER UPDATE OF state ON orders WHEN NEW.state IN ('expired','failed','review') AND OLD.state='pending' BEGIN
 UPDATE inventory SET state='available',order_id=NULL,customer_id=NULL,cart_days=NULL WHERE order_id=NEW.id AND state='reserved';
END;
CREATE TRIGGER cart_checkout AFTER INSERT ON orders WHEN NEW.cart_lines IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM customers WHERE id=NEW.customer_id AND blocked=0 AND deleted=0) THEN RAISE(ABORT,'customer unavailable') END;
 SELECT CASE WHEN NEW.method!='balance' AND (SELECT count(*) FROM orders WHERE customer_id=NEW.customer_id AND state='pending' AND deadline>unixepoch())>5
 THEN RAISE(ABORT,'too many pending') END;
 UPDATE inventory SET (state,order_id,customer_id,cart_days)=(
   'reserved',NEW.id,NEW.customer_id,picks.days
 ) FROM (
   WITH lines AS (
     SELECT l.key AS line,coalesce(b.component,l.value->>'id') AS product,
       l.value->>'quantity' AS units,l.value->>'days' AS days
     FROM json_each(NEW.cart_lines) l LEFT JOIN bundle_lines b ON b.bundle=l.value->>'id'
   ), demand AS (
     SELECT *,sum(units) OVER(PARTITION BY product ORDER BY line) AS last FROM lines
   ), available AS (
     SELECT i.id,i.product_id,row_number() OVER(PARTITION BY i.product_id ORDER BY i.id) AS seq
     FROM buyable_inventory i WHERE i.product_id IN (SELECT product FROM demand)
   )
   SELECT a.id,d.days FROM available a JOIN demand d
   ON a.product_id=d.product AND a.seq>d.last-d.units AND a.seq<=d.last
 ) picks WHERE inventory.id=picks.id;
 SELECT CASE WHEN (SELECT count(*) FROM inventory WHERE order_id=NEW.id) != (
   SELECT sum((l.value->>'quantity')*max(1,(SELECT count(*) FROM bundle_lines WHERE bundle=l.value->>'id')))
   FROM json_each(NEW.cart_lines) l
 ) THEN RAISE(ABORT,'insufficient stock') END;
 UPDATE orders SET state='paid',paid_at=unixepoch() WHERE id=NEW.id AND NEW.method='balance';
END;
