import "../config/env.js";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { db } from "../config/db.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const snapshotDir = resolve(__dirname, "../../data-snapshot");

// Minimal CSV parser that handles quoted fields with embedded commas.
const parseCsv = (text) => {
  const lines = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      // Track inQuotes for newline handling, but keep the quote char so
      // the row parser still sees field delimiters correctly.
      if (inQuotes && text[i + 1] === '"') {
        cur += '""';
        i++;
      } else {
        inQuotes = !inQuotes;
        cur += '"';
      }
    } else if (ch === "\n" && !inQuotes) {
      lines.push(cur);
      cur = "";
    } else if (ch === "\r" && !inQuotes) {
      // skip
    } else {
      cur += ch;
    }
  }
  if (cur.length) lines.push(cur);

  const parseRow = (row) => {
    const out = [];
    let field = "";
    let q = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '"') {
        if (q && row[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          q = !q;
        }
      } else if (ch === "," && !q) {
        out.push(field);
        field = "";
      } else {
        field += ch;
      }
    }
    out.push(field);
    return out;
  };

  const rows = lines.map(parseRow);
  const headers = rows.shift();
  return rows.map((row) => {
    const o = {};
    headers.forEach((h, i) => (o[h] = row[i]));
    return o;
  });
};

const pairsCsv = readFileSync(resolve(snapshotDir, "pairs_rows.csv"), "utf8");
const votesCsv = readFileSync(resolve(snapshotDir, "votes_rows.csv"), "utf8");

const pairs = parseCsv(pairsCsv);
const votes = parseCsv(votesCsv);

console.log(`Read ${pairs.length} pairs, ${votes.length} votes from snapshot`);

const existingCount = db.prepare("SELECT COUNT(*) AS c FROM pairs").get().c;
if (existingCount > 0) {
  console.log(
    `DB already contains ${existingCount} pairs. To reseed, delete data/this-or-that.db first.`
  );
  process.exit(0);
}

const insertPair = db.prepare(`
  INSERT INTO pairs (id, created_at, type, source, option_1_value, option_2_value, option_1_url, option_2_url)
  VALUES (@id, @created_at, @type, @source, @option_1_value, @option_2_value, NULL, NULL)
`);

const insertVote = db.prepare(`
  INSERT OR IGNORE INTO votes (id, option_1_value, option_1_count, option_2_value, option_2_count, pair_id)
  VALUES (@id, @option_1_value, @option_1_count, @option_2_value, @option_2_count, @pair_id)
`);

const insertAll = db.transaction(() => {
  for (const p of pairs) {
    insertPair.run({
      id: parseInt(p.id),
      created_at: p.created_at,
      type: p.type,
      source: p.source,
      option_1_value: p.option_1_value,
      option_2_value: p.option_2_value
    });
  }
  for (const v of votes) {
    insertVote.run({
      id: parseInt(v.id),
      option_1_value: v.option_1_value,
      option_1_count: parseInt(v.option_1_count),
      option_2_value: v.option_2_value,
      option_2_count: parseInt(v.option_2_count),
      pair_id: parseInt(v.pair_id)
    });
  }
});

insertAll();

const after = db.prepare("SELECT COUNT(*) AS c FROM pairs").get().c;
const votesAfter = db.prepare("SELECT COUNT(*) AS c FROM votes").get().c;
console.log(`Seeded ${after} pairs, ${votesAfter} votes.`);
