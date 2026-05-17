import { db } from "../config/db.js";

export const transformPairsForDatabase = (pairs) => {
  return pairs.map((pair) => ({
    type: pair.type,
    source: pair.source,
    option_1_value: pair.option_1,
    option_2_value: pair.option_2
  }));
};

const findDuplicateStmt = db.prepare(`
  SELECT id FROM pairs
  WHERE type = @type
    AND (
      (option_1_value = @option_1_value AND option_2_value = @option_2_value)
      OR (option_1_value = @option_2_value AND option_2_value = @option_1_value)
    )
  LIMIT 1
`);

const insertPairStmt = db.prepare(`
  INSERT INTO pairs (type, source, option_1_value, option_2_value, created_at)
  VALUES (@type, @source, @option_1_value, @option_2_value, @created_at)
`);

export const savePairsToDatabase = (pairs) => {
  const insertedPairs = [];
  const duplicatePairs = [];

  for (const pair of pairs) {
    const existing = findDuplicateStmt.get(pair);
    if (existing) {
      duplicatePairs.push(pair);
      continue;
    }

    const result = insertPairStmt.run({
      ...pair,
      created_at: new Date().toISOString()
    });

    insertedPairs.push({ ...pair, id: result.lastInsertRowid });
  }

  return { insertedPairs, duplicatePairs };
};
