CREATE TABLE IF NOT EXISTS store_mailboxes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  config TEXT NOT NULL,
  secret TEXT NOT NULL,
  active INTEGER NOT NULL CHECK(active IN (0,1))
);
CREATE TABLE IF NOT EXISTS store_mailbox_oauth (
  state TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires INTEGER NOT NULL
);
