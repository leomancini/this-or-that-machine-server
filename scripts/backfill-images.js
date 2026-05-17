import "../config/env.js";
import { db } from "../config/db.js";
import { processImage } from "../utils/imageProcessing.js";
import { getUrlForSource } from "../utils/imageSources.js";
import { saveImageLocal } from "../utils/localStorage.js";

const pairsMissingImages = db
  .prepare(
    "SELECT * FROM pairs WHERE option_1_url IS NULL OR option_2_url IS NULL ORDER BY id"
  )
  .all();

console.log(`Found ${pairsMissingImages.length} pairs missing images`);

const updateUrl = db.prepare(
  "UPDATE pairs SET option_1_url = COALESCE(?, option_1_url), option_2_url = COALESCE(?, option_2_url) WHERE id = ?"
);

let bothFilled = 0;
let partial = 0;
let neither = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fetchAndStore = async (pair, optionNum) => {
  const value =
    optionNum === 1 ? pair.option_1_value : pair.option_2_value;
  const existing =
    optionNum === 1 ? pair.option_1_url : pair.option_2_url;
  if (existing) return existing;

  try {
    const url = await getUrlForSource(pair.source, value, pair.type);
    if (!url) return null;
    const buffer = await processImage(url, pair.source);
    if (!buffer) return null;
    const extension = url.toLowerCase().endsWith(".png") ? ".png" : ".jpg";
    const filename = `${String(pair.id).padStart(5, "0")}_${optionNum}${extension}`;
    return saveImageLocal(buffer, filename);
  } catch (e) {
    console.error(
      `  ! Pair ${pair.id} option ${optionNum} (${value}): ${e.message}`
    );
    return null;
  }
};

for (let i = 0; i < pairsMissingImages.length; i++) {
  const pair = pairsMissingImages[i];
  console.log(
    `[${i + 1}/${pairsMissingImages.length}] #${pair.id} ${pair.source}/${pair.type}: ${pair.option_1_value} vs ${pair.option_2_value}`
  );

  const url1 = await fetchAndStore(pair, 1);
  const url2 = await fetchAndStore(pair, 2);

  updateUrl.run(url1, url2, pair.id);

  if (url1 && url2) {
    bothFilled++;
  } else if (url1 || url2) {
    partial++;
    console.log(`  ~ partial (only one image)`);
  } else {
    neither++;
    console.log(`  x no images (will retry on next backfill run)`);
  }

  // Light per-call throttle to be polite to upstream APIs.
  await sleep(200);
}

const stillMissing = db
  .prepare(
    "SELECT COUNT(*) AS c FROM pairs WHERE option_1_url IS NULL OR option_2_url IS NULL"
  )
  .get().c;

console.log(
  `\nDone. both=${bothFilled} partial=${partial} neither=${neither}. ${stillMissing} pairs still missing at least one image.`
);
