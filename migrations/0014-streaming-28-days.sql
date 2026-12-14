ALTER TABLE inventory ADD COLUMN renewal_due INTEGER NOT NULL DEFAULT 0 CHECK(renewal_due IN (0,1));

UPDATE products SET days=28 WHERE kind IN ('profile','full') AND days<>28;
