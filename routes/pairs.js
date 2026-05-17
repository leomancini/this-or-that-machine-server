import express from "express";
import { z } from "zod";
import { db } from "../config/db.js";
import { generatePairsWithOpenAI } from "../utils/openai.js";
import {
  transformPairsForDatabase,
  savePairsToDatabase
} from "../utils/pairs.js";
import { processImage } from "../utils/imageProcessing.js";
import { getUrlForSource } from "../utils/imageSources.js";
import { saveImageLocal, deleteImageLocal } from "../utils/localStorage.js";

const router = express.Router();
const RECENT_PAIRS_SIZE = 10;
const recentPairs = [];

const PairsResponseSchema = z.object({
  pairs: z.array(
    z.object({
      type: z.string(),
      source: z.string(),
      option_1: z.string(),
      option_2: z.string()
    })
  )
});

const recentPairsForPromptStmt = db.prepare(`
  SELECT type, source, option_1_value, option_2_value
  FROM pairs ORDER BY created_at DESC LIMIT 100
`);

const findPairIdStmt = db.prepare(`
  SELECT id FROM pairs
  WHERE type = ? AND source = ?
    AND option_1_value = ? AND option_2_value = ?
  LIMIT 1
`);

const updatePairImagesStmt = (cols) =>
  db.prepare(
    `UPDATE pairs SET ${cols
      .map((c) => `${c} = @${c}`)
      .join(", ")} WHERE id = @id`
  );

const deletePairStmt = db.prepare("DELETE FROM pairs WHERE id = ?");
const deletePairsStmt = (ids) =>
  db.prepare(`DELETE FROM pairs WHERE id IN (${ids.map(() => "?").join(",")})`);

const generatePairs = async (type, count) => {
  const targetCount = parseInt(count);
  let remainingCount = targetCount;
  let allInsertedPairs = [];
  let allDuplicatePairs = [];
  let attempts = 0;
  const MAX_ATTEMPTS = type ? 5 : 3;

  const samplePairs = recentPairsForPromptStmt.all();
  const randomPairs = samplePairs.sort(() => Math.random() - 0.5).slice(0, 10);

  const existingPairsText = randomPairs
    .map(
      (pair) =>
        `- ${pair.type} (${pair.source}): ${pair.option_1_value} vs ${pair.option_2_value}`
    )
    .join("\n");

  while (remainingCount > 0 && attempts < MAX_ATTEMPTS) {
    const response = await generatePairsWithOpenAI(
      type,
      existingPairsText,
      allDuplicatePairs,
      { count: remainingCount }
    );
    const event = JSON.parse(response.output_text);
    const validatedPairs = PairsResponseSchema.parse(event);
    const transformedPairs = transformPairsForDatabase(validatedPairs.pairs);

    const { insertedPairs, duplicatePairs } =
      savePairsToDatabase(transformedPairs);

    allInsertedPairs = [...allInsertedPairs, ...insertedPairs];
    allDuplicatePairs = [...allDuplicatePairs, ...duplicatePairs];
    remainingCount = targetCount - allInsertedPairs.length;
    attempts++;

    if (remainingCount === 0) break;
  }

  return {
    pairs: allInsertedPairs.slice(0, targetCount),
    duplicates: allDuplicatePairs,
    attempts
  };
};

const addImagesToPairs = async (pairs) => {
  const results = [];
  const rowsToDelete = [];

  for (const pair of pairs) {
    try {
      const updates = {};
      let foundImage1 = false;
      let foundImage2 = false;

      let pairId = pair.id;
      if (!pairId) {
        const found = findPairIdStmt.get(
          pair.type,
          pair.source,
          pair.option_1_value,
          pair.option_2_value
        );
        if (!found) throw new Error("Pair not found in DB");
        pairId = found.id;
      }

      const url1 = await getUrlForSource(
        pair.source,
        pair.option_1_value,
        pair.type
      );
      if (url1) {
        const processedImage1 = await processImage(url1, pair.source);
        if (processedImage1) {
          const extension1 = url1.toLowerCase().endsWith(".png")
            ? ".png"
            : ".jpg";
          const filename1 = `${String(pairId).padStart(5, "0")}_1${extension1}`;
          const storedUrl1 = saveImageLocal(processedImage1, filename1);
          if (storedUrl1) {
            updates.option_1_url = storedUrl1;
            foundImage1 = true;
          }
        }
      }

      const url2 = await getUrlForSource(
        pair.source,
        pair.option_2_value,
        pair.type
      );
      if (url2) {
        const processedImage2 = await processImage(url2, pair.source);
        if (processedImage2) {
          const extension2 = url2.toLowerCase().endsWith(".png")
            ? ".png"
            : ".jpg";
          const filename2 = `${String(pairId).padStart(5, "0")}_2${extension2}`;
          const storedUrl2 = saveImageLocal(processedImage2, filename2);
          if (storedUrl2) {
            updates.option_2_url = storedUrl2;
            foundImage2 = true;
          }
        }
      }

      if (Object.keys(updates).length > 0) {
        try {
          updatePairImagesStmt(Object.keys(updates)).run({
            ...updates,
            id: pairId
          });
          results.push({ id: pairId, updates });
        } catch (updateError) {
          results.push({ id: pairId, error: updateError.message });
        }
      }

      if (!foundImage1 || !foundImage2) {
        rowsToDelete.push(pairId);
      }
    } catch (error) {
      console.error(`Error processing pair: ${error.message}`);
      results.push({ id: pair.id, error: error.message });
      if (pair.id) rowsToDelete.push(pair.id);
    }
  }

  if (rowsToDelete.length > 0) {
    try {
      deletePairsStmt(rowsToDelete).run(...rowsToDelete);
    } catch (deleteError) {
      console.error(`Error deleting rows: ${deleteError.message}`);
    }
  }

  return {
    updated: results.filter((r) => !r.error).length,
    deleted: rowsToDelete.length,
    details: { results, deleted: rowsToDelete }
  };
};

router.get("/generate-pairs", async (req, res) => {
  try {
    const { count = 10 } = req.query;
    const { pairs, duplicates, attempts } = await generatePairs(null, count);
    res.json({
      inserted: pairs,
      duplicates,
      attempts,
      message: `Successfully inserted ${pairs.length} new pairs after ${attempts} attempt(s), found ${duplicates.length} duplicates`
    });
  } catch (error) {
    console.error(`Error: ${error.message}`);
    if (error instanceof z.ZodError) {
      res
        .status(400)
        .json({ error: "Invalid response format", details: error.errors });
    } else {
      res.status(500).json({ error: "Failed to generate pairs" });
    }
  }
});

router.get("/generate-pairs-by-type", async (req, res) => {
  try {
    const { type, count = 10 } = req.query;
    if (!type) return res.status(400).json({ error: "type is required" });

    const { pairs, duplicates, attempts } = await generatePairs(type, count);
    res.json({
      inserted: pairs,
      duplicates,
      attempts,
      message: `Successfully inserted ${pairs.length} new pairs after ${attempts} attempt(s), found ${duplicates.length} duplicates`
    });
  } catch (error) {
    console.error(`Error: ${error.message}`);
    if (error instanceof z.ZodError) {
      res
        .status(400)
        .json({ error: "Invalid response format", details: error.errors });
    } else {
      res.status(500).json({ error: "Failed to generate pairs" });
    }
  }
});

const countPairsStmt = db.prepare("SELECT COUNT(*) AS c FROM pairs");
const getPairAtOffsetStmt = db.prepare(`
  SELECT id, type, source, option_1_value, option_2_value,
         option_1_url, option_2_url, created_at
  FROM pairs LIMIT 1 OFFSET ?
`);

router.get("/get-random-pair", (req, res) => {
  try {
    const total = countPairsStmt.get().c;
    if (total === 0)
      return res.status(404).json({ error: "No pairs available" });

    let data;
    let attempts = 0;
    const MAX_ATTEMPTS = 10;
    do {
      const randomOffset = Math.floor(Math.random() * total);
      data = getPairAtOffsetStmt.get(randomOffset);
      attempts++;
      if (attempts >= MAX_ATTEMPTS) break;
    } while (data && recentPairs.includes(data.id));

    recentPairs.push(data.id);
    if (recentPairs.length > RECENT_PAIRS_SIZE) recentPairs.shift();

    res.json({
      id: data.id,
      type: data.type,
      source: data.source,
      created_at: data.created_at,
      options: [
        { value: data.option_1_value, url: data.option_1_url },
        { value: data.option_2_value, url: data.option_2_url }
      ]
    });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Failed to fetch random pair" });
  }
});

router.get("/get-all-pairs", (req, res) => {
  try {
    const { type, source, limit = 20, offset = 0 } = req.query;

    const where = [];
    const params = [];
    if (type) {
      where.push("type = ?");
      params.push(type);
    }
    if (source) {
      where.push("source = ?");
      params.push(source);
    }

    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const lim = parseInt(limit);
    const off = parseInt(offset);

    const pairs = db
      .prepare(
        `SELECT * FROM pairs ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...params, lim, off);

    const allVotes = db.prepare("SELECT * FROM votes").all();
    const votesMap = new Map();
    allVotes.forEach((v) => votesMap.set(v.pair_id, v));

    const formattedData = pairs.map((pair) => {
      const voteData = votesMap.get(pair.id) || {
        option_1_count: 0,
        option_2_count: 0
      };
      return {
        id: pair.id,
        type: pair.type,
        source: pair.source,
        created_at: pair.created_at,
        options: [
          {
            value: pair.option_1_value,
            url: pair.option_1_url,
            votes: voteData.option_1_count
          },
          {
            value: pair.option_2_value,
            url: pair.option_2_url,
            votes: voteData.option_2_count
          }
        ]
      };
    });

    res.json(formattedData);
  } catch (error) {
    console.error("Error fetching pairs:", error);
    res.status(500).json({ error: "Failed to fetch pairs" });
  }
});

const getPairUrlsStmt = db.prepare(
  "SELECT option_1_url, option_2_url FROM pairs WHERE id = ?"
);
const deleteVotesByPairStmt = db.prepare("DELETE FROM votes WHERE pair_id = ?");

router.delete("/delete-pair", (req, res) => {
  try {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: "Pair ID is required" });

    const pair = getPairUrlsStmt.get(id);
    if (!pair) return res.status(404).json({ error: "Pair not found" });

    if (pair.option_1_url) {
      const filename = pair.option_1_url.split("/").pop();
      deleteImageLocal(filename);
    }
    if (pair.option_2_url) {
      const filename = pair.option_2_url.split("/").pop();
      deleteImageLocal(filename);
    }

    deleteVotesByPairStmt.run(id);
    deletePairStmt.run(id);

    res.json({
      message: "Pair, associated votes, and images deleted successfully"
    });
  } catch (error) {
    console.error(`Error deleting pair: ${error.message}`);
    res.status(500).json({ error: "Failed to delete pair" });
  }
});

router.get("/get-all-pair-ids", (req, res) => {
  try {
    const { type, source } = req.query;
    const where = [];
    const params = [];
    if (type) {
      where.push("type = ?");
      params.push(type);
    }
    if (source) {
      where.push("source = ?");
      params.push(source);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT id FROM pairs ${whereSql} ORDER BY created_at DESC`)
      .all(...params);
    res.json(rows.map((r) => r.id));
  } catch (error) {
    console.error("Error fetching pair IDs:", error);
    res.status(500).json({ error: "Failed to fetch pair IDs" });
  }
});

const pairsMissingImagesStmt = db.prepare(`
  SELECT * FROM pairs
  WHERE option_1_url IS NULL OR option_2_url IS NULL
`);

router.get("/add-images", async (req, res) => {
  try {
    const pairsWithoutImages = pairsMissingImagesStmt.all();

    if (!pairsWithoutImages || pairsWithoutImages.length === 0) {
      return res.json({ message: "No pairs without images found" });
    }

    const imageResults = await addImagesToPairs(pairsWithoutImages);

    res.json({
      message: `Processed ${pairsWithoutImages.length} pairs`,
      ...imageResults
    });
  } catch (error) {
    console.error("Error adding images:", error);
    res.status(500).json({ error: "Failed to add images" });
  }
});

router.get("/generate-pairs-with-images", async (req, res) => {
  try {
    const { count = 10 } = req.query;
    const { pairs, duplicates, attempts } = await generatePairs(null, count);
    const imageResults = await addImagesToPairs(pairs);

    res.json({
      message: `Generated and processed ${pairs.length} pairs`,
      inserted: pairs.length,
      duplicates: duplicates.length,
      attempts,
      imageResults
    });
  } catch (error) {
    console.error(`Error: ${error.message}`);
    if (error instanceof z.ZodError) {
      res
        .status(400)
        .json({ error: "Invalid response format", details: error.errors });
    } else {
      res.status(500).json({ error: "Failed to generate pairs with images" });
    }
  }
});

export default router;
