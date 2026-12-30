CREATE TABLE usage (
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, name, value)
) WITHOUT ROWID;
