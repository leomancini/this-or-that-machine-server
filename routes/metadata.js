import express from "express";
import { db } from "../config/db.js";
import VALID_TYPE_SOURCE_COMBINATIONS from "../config/types.json" assert { type: "json" };

const router = express.Router();

const distinctTypesStmt = db.prepare("SELECT DISTINCT type FROM pairs");
const distinctSourcesStmt = db.prepare("SELECT DISTINCT source FROM pairs");

router.get("/", (req, res) => {
  try {
    const types = distinctTypesStmt.all().map((r) => r.type);
    const sources = distinctSourcesStmt.all().map((r) => r.source);
    res.json({ types, sources });
  } catch (error) {
    console.error("Error fetching metadata:", error);
    res.status(500).json({ error: "Failed to fetch metadata" });
  }
});

router.get("/valid-types", (req, res) => {
  try {
    res.json({ valid_types: Object.keys(VALID_TYPE_SOURCE_COMBINATIONS) });
  } catch (error) {
    console.error("Error fetching valid types:", error);
    res.status(500).json({ error: "Failed to fetch valid types" });
  }
});

router.get("/valid-sources", (req, res) => {
  try {
    const validSources = [
      ...new Set(
        Object.values(VALID_TYPE_SOURCE_COMBINATIONS).map((t) => t.source)
      )
    ];
    res.json({ valid_sources: validSources });
  } catch (error) {
    console.error("Error fetching valid sources:", error);
    res.status(500).json({ error: "Failed to fetch valid sources" });
  }
});

export default router;
