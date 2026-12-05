ALTER TABLE inventory ADD COLUMN portal_subject_preferences TEXT
  CHECK(portal_subject_preferences IS NULL OR json_valid(portal_subject_preferences));
