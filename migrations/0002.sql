CREATE TABLE sessions(token_hash TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('admin','customer')), customer_id TEXT REFERENCES customers(id), expires INTEGER NOT NULL);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE TABLE auth_limits(key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, until INTEGER NOT NULL);
