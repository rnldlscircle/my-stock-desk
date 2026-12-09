CREATE TABLE IF NOT EXISTS stocks (
  member   TEXT NOT NULL,
  ticker   TEXT NOT NULL,
  name     TEXT,
  owned    INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (member, ticker)
);
CREATE TABLE IF NOT EXISTS log (
  at     TEXT NOT NULL DEFAULT (datetime('now')),
  member TEXT, action TEXT, ticker TEXT, ip TEXT
);
