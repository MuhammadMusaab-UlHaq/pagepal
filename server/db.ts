import { DatabaseSync } from 'node:sqlite'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_salt BLOB NOT NULL,
  password_hash BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  page_count INTEGER NOT NULL,
  section_count INTEGER NOT NULL,
  paragraph_count INTEGER NOT NULL,
  sections TEXT NOT NULL,
  thumbnail BLOB,
  pdf BLOB NOT NULL
);

-- In their own table, so saving a place every few seconds never rewrites the PDF row.
CREATE TABLE IF NOT EXISTS positions (
  doc_id TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE,
  position TEXT NOT NULL,
  saved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reading_marks (
  doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  paragraph_id TEXT NOT NULL,
  mark TEXT NOT NULL,
  PRIMARY KEY (doc_id, paragraph_id)
);

CREATE INDEX IF NOT EXISTS docs_by_user ON docs (user_id, added_at);

-- Study sessions and their event logs. Removing a PDF keeps its sessions' logs for the study.
CREATE TABLE IF NOT EXISTS study_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_id TEXT REFERENCES docs(id) ON DELETE SET NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS session_events (
  session_id TEXT NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  PRIMARY KEY (session_id, seq)
);

CREATE INDEX IF NOT EXISTS open_study_sessions_by_user ON study_sessions (user_id) WHERE ended_at IS NULL;
-- ON DELETE SET NULL looks sessions up by doc when a PDF is removed.
CREATE INDEX IF NOT EXISTS study_sessions_by_doc ON study_sessions (doc_id);
`

/** Opens (or creates) the database. Pass ':memory:' for a throwaway one. */
export function openDatabase(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true })
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA)
  if (!db.prepare("SELECT 1 FROM pragma_table_info('docs') WHERE name = 'format'").get()) {
    db.exec("ALTER TABLE docs ADD COLUMN format TEXT NOT NULL DEFAULT 'pdf'")
  }
  return db
}
