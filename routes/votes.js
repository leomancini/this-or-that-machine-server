import express from "express";
import { db } from "../config/db.js";
import { broadcast } from "../utils/broadcast.js";

const router = express.Router();

const getPairByIdStmt = db.prepare(`
  SELECT id, option_1_value, option_2_value, option_1_url, option_2_url
  FROM pairs WHERE id = ?
`);

const getVoteByValuesStmt = db.prepare(`
  SELECT * FROM votes
  WHERE option_1_value = ? AND option_2_value = ?
`);

const updateVoteStmt = db.prepare(`
  UPDATE votes
  SET option_1_count = @option_1_count,
      option_2_count = @option_2_count,
      pair_id = @pair_id
  WHERE id = @id
`);

const insertVoteStmt = db.prepare(`
  INSERT INTO votes (option_1_value, option_2_value, option_1_count, option_2_count, pair_id)
  VALUES (@option_1_value, @option_2_value, @option_1_count, @option_2_count, @pair_id)
`);

router.get("/vote", (req, res) => {
  try {
    const { id, option } = req.query;

    if (!id || !option) {
      return res.status(400).json({ error: "id and option are required" });
    }

    if (option !== "1" && option !== "2") {
      return res.status(400).json({ error: "option must be 1 or 2" });
    }

    const pair = getPairByIdStmt.get(id);
    if (!pair) {
      return res.status(404).json({ error: "Pair not found" });
    }

    const existingVotes = getVoteByValuesStmt.get(
      pair.option_1_value,
      pair.option_2_value
    );

    let voteData;
    if (existingVotes) {
      const updateData = {
        id: existingVotes.id,
        option_1_count:
          option === "1"
            ? existingVotes.option_1_count + 1
            : existingVotes.option_1_count,
        option_2_count:
          option === "2"
            ? existingVotes.option_2_count + 1
            : existingVotes.option_2_count,
        pair_id: pair.id
      };

      updateVoteStmt.run(updateData);
      voteData = { ...existingVotes, ...updateData };
    } else {
      const newVote = {
        option_1_value: pair.option_1_value,
        option_2_value: pair.option_2_value,
        option_1_count: option === "1" ? 1 : 0,
        option_2_count: option === "2" ? 1 : 0,
        pair_id: pair.id
      };

      const result = insertVoteStmt.run(newVote);
      voteData = { id: result.lastInsertRowid, ...newVote };
    }

    broadcast({
      type: "vote",
      data: {
        pair_id: pair.id,
        option_1: {
          value: pair.option_1_value,
          count: voteData.option_1_count,
          url: pair.option_1_url
        },
        option_2: {
          value: pair.option_2_value,
          count: voteData.option_2_count,
          url: pair.option_2_url
        }
      }
    });

    return res.json({
      message: "Vote processed successfully",
      votes: voteData
    });
  } catch (error) {
    console.error("Error processing vote:", error.message);
    res.status(500).json({ error: "Failed to process vote" });
  }
});

const getAllVotesStmt = db.prepare("SELECT * FROM votes");
const getPairsByIdsStmt = (ids) =>
  db.prepare(
    `SELECT id, option_1_value, option_2_value, option_1_url, option_2_url
     FROM pairs WHERE id IN (${ids.map(() => "?").join(",")})
     ORDER BY created_at DESC`
  );

router.get("/get-all-votes", (req, res) => {
  try {
    const { limit = 20, offset = 0 } = req.query;
    const lim = parseInt(limit);
    const off = parseInt(offset);

    const votes = getAllVotesStmt.all();
    const pairIds = votes.map((v) => v.pair_id);

    if (pairIds.length === 0) {
      return res.json({ votes: [], total: 0, has_more: false });
    }

    const pairsAll = getPairsByIdsStmt(pairIds).all(...pairIds);
    const pairs = pairsAll.slice(off, off + lim);

    const votesMap = new Map();
    votes.forEach((vote) => votesMap.set(vote.pair_id, vote));

    const formattedVotes = pairs
      .map((pair) => {
        const voteData = votesMap.get(pair.id);
        const totalVotes = voteData.option_1_count + voteData.option_2_count;
        const majority = Math.abs(
          voteData.option_1_count - voteData.option_2_count
        );
        const winningPercentage =
          totalVotes > 0
            ? Math.max(
                voteData.option_1_count / totalVotes,
                voteData.option_2_count / totalVotes
              )
            : 0;

        return {
          pair_id: pair.id,
          option_1: {
            value: pair.option_1_value,
            count: voteData.option_1_count,
            url: pair.option_1_url
          },
          option_2: {
            value: pair.option_2_value,
            count: voteData.option_2_count,
            url: pair.option_2_url
          },
          total_votes: totalVotes,
          majority,
          winning_percentage: winningPercentage
        };
      })
      .sort((a, b) => {
        const scoreA = a.winning_percentage * a.total_votes;
        const scoreB = b.winning_percentage * b.total_votes;
        return scoreB - scoreA;
      })
      .map(({ pair_id, option_1, option_2 }) => ({
        pair_id,
        option_1,
        option_2
      }));

    res.json({
      votes: formattedVotes,
      total: pairsAll.length,
      has_more: off + lim < pairsAll.length
    });
  } catch (error) {
    console.error("Error fetching votes:", error);
    res.status(500).json({ error: "Failed to fetch votes" });
  }
});

const getPairsWithVotesStmt = db.prepare(`
  SELECT p.id, p.type, p.source, p.option_1_value, p.option_2_value,
         p.option_1_url, p.option_2_url, p.created_at,
         v.option_1_count, v.option_2_count
  FROM pairs p
  INNER JOIN votes v ON v.pair_id = p.id
  WHERE v.option_1_count > 0 OR v.option_2_count > 0
`);

router.get("/get-random-pair-votes", (req, res) => {
  try {
    const pairsWithVotes = getPairsWithVotesStmt.all();
    if (pairsWithVotes.length === 0) {
      return res.status(404).json({ error: "No pairs with votes found" });
    }

    const randomPair =
      pairsWithVotes[Math.floor(Math.random() * pairsWithVotes.length)];

    res.json({
      id: randomPair.id,
      options: [
        {
          value: randomPair.option_1_value,
          url: randomPair.option_1_url,
          votes: randomPair.option_1_count || 0
        },
        {
          value: randomPair.option_2_value,
          url: randomPair.option_2_url,
          votes: randomPair.option_2_count || 0
        }
      ]
    });
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Failed to fetch random pair votes" });
  }
});

export default router;
