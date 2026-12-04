ALTER TABLE products ADD COLUMN approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN discount INTEGER NOT NULL DEFAULT 0 CHECK(discount BETWEEN 0 AND 99);
ALTER TABLE products ADD COLUMN warranty TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN delivery TEXT NOT NULL DEFAULT '';
UPDATE products SET price_cop=CASE id WHEN '0' THEN 11000 WHEN '1' THEN 3 WHEN '2' THEN 5 WHEN '3' THEN 4 WHEN '4' THEN 0 WHEN '5' THEN 5 WHEN '6' THEN 9 WHEN '7' THEN 16 END, days=CASE WHEN id='7' THEN 30 ELSE 28 END, position=CAST(id AS INTEGER) WHERE id IN ('0','1','2','3','4','5','6','7') AND price_cop=0;
ALTER TABLE customers ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customers ADD COLUMN balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0);
CREATE TABLE settings(id INTEGER PRIMARY KEY CHECK(id=1), rate INTEGER, rate_source TEXT, rate_at INTEGER, wompi INTEGER NOT NULL DEFAULT 0, sales INTEGER NOT NULL DEFAULT 0);
INSERT INTO settings(id) VALUES(1);
CREATE TABLE audit(id INTEGER PRIMARY KEY, action TEXT NOT NULL, subject TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()));
CREATE TABLE orders(
 id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), product_id TEXT REFERENCES products(id),
 name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0), unit_amount INTEGER NOT NULL CHECK(unit_amount>0),
 cop INTEGER NOT NULL CHECK(cop>0), currency TEXT NOT NULL CHECK(currency IN ('COP','USD')),
 rate INTEGER, rate_source TEXT, rate_at INTEGER, days INTEGER NOT NULL, warranty TEXT NOT NULL, delivery TEXT NOT NULL,
 method TEXT NOT NULL CHECK(method IN ('balance','wompi')), state TEXT NOT NULL DEFAULT 'pending'
 CHECK(state IN ('pending','paid','failed','expired','review','refunded')),
 created INTEGER NOT NULL DEFAULT(unixepoch()), deadline INTEGER NOT NULL, paid_at INTEGER,
 CHECK(method!='balance' OR product_id IS NOT NULL)
);
ALTER TABLE inventory ADD COLUMN order_id TEXT REFERENCES orders(id);
ALTER TABLE inventory ADD COLUMN retired INTEGER NOT NULL DEFAULT 0;
CREATE INDEX inventory_checkout ON inventory(product_id,state,retired);
CREATE INDEX inventory_order ON inventory(order_id);
CREATE INDEX orders_customer ON orders(customer_id,created);
CREATE INDEX orders_pending ON orders(state,deadline);
CREATE TABLE receipts(provider TEXT NOT NULL, tx TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id),
 gross INTEGER NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(provider,tx));
CREATE TABLE ledger(id INTEGER PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), order_id TEXT UNIQUE REFERENCES orders(id), cop INTEGER NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()));
CREATE TABLE bundle_lines(bundle TEXT REFERENCES products(id), component TEXT REFERENCES products(id), PRIMARY KEY(bundle,component));
INSERT INTO bundle_lines VALUES('6','1'),('6','3'),('6','5');
CREATE VIEW buyable_inventory AS
 SELECT i.* FROM inventory i WHERE i.retired=0 AND i.state='available' AND NOT EXISTS(
 SELECT 1 FROM inventory j WHERE j.account_id=i.account_id AND j.state!='available' AND (j.profile_id IS NULL OR i.profile_id IS NULL));
CREATE TRIGGER order_checkout AFTER INSERT ON orders BEGIN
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
 expires_at=datetime(NEW.paid_at,'unixepoch','+'||NEW.days||' days') WHERE order_id=NEW.id AND state='reserved';
 UPDATE customers SET balance=balance+CASE WHEN NEW.method='balance' THEN -NEW.cop ELSE NEW.cop END
 WHERE id=NEW.customer_id AND (NEW.product_id IS NULL OR NEW.method='balance');
 INSERT INTO ledger(customer_id,order_id,cop,reason) SELECT NEW.customer_id,NEW.id,
 CASE WHEN NEW.method='balance' THEN -NEW.cop ELSE NEW.cop END,
 CASE WHEN NEW.method='balance' THEN 'compra' ELSE 'recarga' END
 WHERE NEW.product_id IS NULL OR NEW.method='balance';
END;
CREATE TRIGGER order_release AFTER UPDATE OF state ON orders WHEN NEW.state IN ('expired','failed','review') AND OLD.state='pending' BEGIN
 UPDATE inventory SET state='available',order_id=NULL,customer_id=NULL WHERE order_id=NEW.id AND state='reserved';
END;
CREATE TABLE refunds(order_id TEXT PRIMARY KEY REFERENCES orders(id), reference TEXT NOT NULL UNIQUE, created INTEGER NOT NULL DEFAULT(unixepoch()));
CREATE TRIGGER record_refund AFTER INSERT ON refunds BEGIN
 UPDATE customers SET balance=balance + (
   SELECT CASE WHEN method='balance' THEN cop WHEN product_id IS NULL AND state='paid' THEN -cop ELSE 0 END FROM orders WHERE id=NEW.order_id
 ) WHERE id=(SELECT customer_id FROM orders WHERE id=NEW.order_id);
 INSERT INTO ledger(customer_id,cop,reason) SELECT customer_id,CASE WHEN method='balance' THEN cop ELSE -cop END,'devolución '||id
 FROM orders WHERE id=NEW.order_id AND (method='balance' OR (state='paid' AND product_id IS NULL));
 UPDATE orders SET state='refunded' WHERE id=NEW.order_id;
END;
ALTER TABLE profiles ADD COLUMN canonical TEXT NOT NULL DEFAULT '';
UPDATE profiles SET canonical=lower(trim(name));
CREATE UNIQUE INDEX profiles_canonical ON profiles(account_id,canonical);
CREATE TABLE operation_guard(ok INTEGER CHECK(ok=1));

UPDATE products SET warranty='🍿 Pruebas y me cuentas cualquier novedad😊

CONDICIONES
- 🚫NO cambiar nombres
- 🚫NO cambiar imagen
- 🚫NO cambiar Pin ni contraseña
- 🚫NO añadir miembro extra
- 📲1 solo dispositivo por pantalla comprada.

⚠️Si incumples alguna de estas condiciones, pierdes la cuenta sin derecho a garantía o devolución de dinero.⚠️

La duración de la cuenta es de 27 a 28 días. Por cada mes adquirido.' WHERE id IN ('0','1','3','5','6') AND warranty='';
UPDATE products SET delivery='Netflix Premium' WHERE id='0' AND delivery='';
CREATE TABLE adjustments(reference TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), cop INTEGER NOT NULL CHECK(cop!=0));
CREATE TRIGGER adjust_balance AFTER INSERT ON adjustments BEGIN
 UPDATE customers SET balance=balance+NEW.cop WHERE id=NEW.customer_id;
 INSERT INTO ledger(customer_id,cop,reason) VALUES(NEW.customer_id,NEW.cop,'ajuste '||NEW.reference);
END;
