PRAGMA foreign_keys=ON;
CREATE TABLE customers(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE UNIQUE, phone TEXT NOT NULL, password_hash TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE products(id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('full','profile','other')), price_cop INTEGER NOT NULL CHECK(price_cop>=0), days INTEGER NOT NULL CHECK(days>0), image TEXT, description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)));
CREATE TABLE accounts(id TEXT PRIMARY KEY, service TEXT NOT NULL, account_key TEXT NOT NULL, encrypted_credentials TEXT NOT NULL, UNIQUE(service,account_key));
CREATE TABLE profiles(id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL, encrypted_pin TEXT, UNIQUE(account_id,name));
CREATE TABLE inventory(id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), account_id TEXT NOT NULL REFERENCES accounts(id), profile_id TEXT REFERENCES profiles(id), state TEXT NOT NULL DEFAULT 'available' CHECK(state IN ('available','reserved','sold')), customer_id TEXT REFERENCES customers(id), sold_at TEXT, expires_at TEXT, CHECK(state!='sold' OR (customer_id IS NOT NULL AND sold_at IS NOT NULL AND expires_at IS NOT NULL)));
CREATE UNIQUE INDEX inventory_full ON inventory(account_id) WHERE profile_id IS NULL;
CREATE UNIQUE INDEX inventory_profile ON inventory(profile_id) WHERE profile_id IS NOT NULL;
CREATE TRIGGER inventory_insert_guard BEFORE INSERT ON inventory BEGIN
 SELECT CASE WHEN NEW.profile_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM profiles WHERE id=NEW.profile_id AND account_id=NEW.account_id) THEN RAISE(ABORT,'profile account mismatch') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory i WHERE i.account_id=NEW.account_id AND (i.profile_id IS NULL OR NEW.profile_id IS NULL) AND (i.state!='available' AND NEW.state!='available')) THEN RAISE(ABORT,'account conflict') END;
END;
CREATE TRIGGER inventory_update_guard BEFORE UPDATE ON inventory BEGIN
 SELECT CASE WHEN NEW.account_id!=OLD.account_id OR NEW.profile_id IS NOT OLD.profile_id THEN RAISE(ABORT,'immutable inventory identity') END;
 SELECT CASE WHEN OLD.state='sold' AND NEW.state!='sold' THEN RAISE(ABORT,'sold inventory immutable') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory i WHERE i.id!=NEW.id AND i.account_id=NEW.account_id AND (i.profile_id IS NULL OR NEW.profile_id IS NULL) AND (i.state!='available' AND NEW.state!='available')) THEN RAISE(ABORT,'account conflict') END;
END;
