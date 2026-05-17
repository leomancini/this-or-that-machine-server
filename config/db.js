import Database from "better-sqlite3";
import { mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { DATA_DIR } from "./env.js";

const dbPath = resolve(DATA_DIR, "this-or-that.db");
mkdirSync(dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS pairs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    type TEXT NOT NULL,
    source TEXT NOT NULL,
    option_1_value TEXT NOT NULL,
    option_1_url TEXT,
    option_2_value TEXT NOT NULL,
    option_2_url TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_pairs_type ON pairs(type);
  CREATE INDEX IF NOT EXISTS idx_pairs_source ON pairs(source);
  CREATE INDEX IF NOT EXISTS idx_pairs_created_at ON pairs(created_at);

  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    option_1_value TEXT NOT NULL,
    option_1_count INTEGER NOT NULL DEFAULT 0,
    option_2_value TEXT NOT NULL,
    option_2_count INTEGER NOT NULL DEFAULT 0,
    pair_id INTEGER NOT NULL,
    UNIQUE (option_1_value, option_2_value)
  );
  CREATE INDEX IF NOT EXISTS idx_votes_pair_id ON votes(pair_id);
`);
