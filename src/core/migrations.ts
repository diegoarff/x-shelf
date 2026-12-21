import type { Database } from "bun:sqlite";

export const LATEST_SCHEMA_VERSION = 3;

interface Migration {
  version: number;
  name: string;
  up(db: Database): void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "baseline_tables",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS tweets (
          id TEXT PRIMARY KEY,
          url TEXT NOT NULL,
          author_handle TEXT NOT NULL,
          author_name TEXT NOT NULL DEFAULT '',
          author_avatar TEXT NOT NULL DEFAULT '',
          text TEXT NOT NULL DEFAULT '',
          quoted_text TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'like' CHECK(source IN ('like', 'bookmark', 'both')),
          created_at TEXT NOT NULL DEFAULT '',
          display_date TEXT NOT NULL DEFAULT '',
          synced_at TEXT NOT NULL,
          media_json TEXT NOT NULL DEFAULT '[]',
          raw_json TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          pinned INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_tweets_created_at ON tweets(created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_tweets_source ON tweets(source);
        CREATE INDEX IF NOT EXISTS idx_tweets_archived ON tweets(archived);
        CREATE INDEX IF NOT EXISTS idx_tweets_author_lower ON tweets(LOWER(author_handle));

        CREATE TABLE IF NOT EXISTS topics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          color TEXT NOT NULL DEFAULT '#2563EB',
          description TEXT NOT NULL DEFAULT '',
          parent_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
          position INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tweet_topics (
          tweet_id TEXT NOT NULL REFERENCES tweets(id) ON DELETE CASCADE,
          topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
          assigned_at TEXT NOT NULL,
          assigned_by TEXT NOT NULL DEFAULT 'user',
          PRIMARY KEY (tweet_id, topic_id)
        );

        CREATE INDEX IF NOT EXISTS idx_tweet_topics_topic ON tweet_topics(topic_id);

        CREATE TABLE IF NOT EXISTS sync_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source TEXT NOT NULL,
          status TEXT NOT NULL,
          fetched_count INTEGER NOT NULL DEFAULT 0,
          added_count INTEGER NOT NULL DEFAULT 0,
          message TEXT NOT NULL DEFAULT '',
          started_at TEXT NOT NULL,
          finished_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: "topics_parent_id_and_indexes",
    up(db) {
      const cols = db.query(`PRAGMA table_info(topics)`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === "parent_id")) {
        db.exec(
          `ALTER TABLE topics ADD COLUMN parent_id INTEGER REFERENCES topics(id) ON DELETE SET NULL;`
        );
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_topics_parent ON topics(parent_id);
        CREATE INDEX IF NOT EXISTS idx_tweets_author_lower ON tweets(LOWER(author_handle));
        CREATE INDEX IF NOT EXISTS idx_tweets_pinned_archived ON tweets(archived, pinned DESC);
      `);
    },
  },
  {
    version: 3,
    name: "fts5_external_content_triggers",
    up(db) {
      // Replace legacy standalone tweets_fts with external-content FTS5 kept in sync
      // automatically by SQLite triggers (zero manual sync drift, faster bulk upserts).
      db.exec(`
        DROP TRIGGER IF EXISTS tweets_ai;
        DROP TRIGGER IF EXISTS tweets_ad;
        DROP TRIGGER IF EXISTS tweets_au;
        DROP TABLE IF EXISTS tweets_fts;

        CREATE VIRTUAL TABLE tweets_fts USING fts5(
          author_handle,
          author_name,
          text,
          quoted_text,
          note,
          content='tweets',
          content_rowid='rowid',
          tokenize='unicode61'
        );

        CREATE TRIGGER tweets_ai AFTER INSERT ON tweets BEGIN
          INSERT INTO tweets_fts(rowid, author_handle, author_name, text, quoted_text, note)
          VALUES (new.rowid, new.author_handle, new.author_name, new.text, new.quoted_text, new.note);
        END;

        CREATE TRIGGER tweets_ad AFTER DELETE ON tweets BEGIN
          INSERT INTO tweets_fts(tweets_fts, rowid, author_handle, author_name, text, quoted_text, note)
          VALUES ('delete', old.rowid, old.author_handle, old.author_name, old.text, old.quoted_text, old.note);
        END;

        CREATE TRIGGER tweets_au AFTER UPDATE OF author_handle, author_name, text, quoted_text, note ON tweets BEGIN
          INSERT INTO tweets_fts(tweets_fts, rowid, author_handle, author_name, text, quoted_text, note)
          VALUES ('delete', old.rowid, old.author_handle, old.author_name, old.text, old.quoted_text, old.note);
          INSERT INTO tweets_fts(rowid, author_handle, author_name, text, quoted_text, note)
          VALUES (new.rowid, new.author_handle, new.author_name, new.text, new.quoted_text, new.note);
        END;

        INSERT INTO tweets_fts(tweets_fts) VALUES ('rebuild');
      `);
    },
  },
];

export function configurePragmas(db: Database): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;
    PRAGMA mmap_size = 67108864;
  `);
}

export function runMigrations(db: Database): { from: number; to: number; applied: string[] } {
  const row = db.query(`PRAGMA user_version`).get() as { user_version: number } | null;
  const startVersion = row?.user_version ?? 0;
  const applied: string[] = [];

  for (const m of MIGRATIONS) {
    if (m.version <= startVersion) continue;
    const tx = db.transaction(() => {
      m.up(db);
      db.exec(`PRAGMA user_version = ${m.version};`);
    });
    tx.immediate();
    applied.push(`${m.version}:${m.name}`);
  }

  return {
    from: startVersion,
    to: Math.max(startVersion, LATEST_SCHEMA_VERSION),
    applied,
  };
}
