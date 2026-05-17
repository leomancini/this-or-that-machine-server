import { mkdirSync, writeFileSync, unlinkSync, existsSync } from "fs";
import { resolve } from "path";
import { DATA_DIR, PUBLIC_BASE_URL } from "../config/env.js";

const imagesDir = resolve(DATA_DIR, "images");
mkdirSync(imagesDir, { recursive: true });

export const saveImageLocal = (buffer, filename) => {
  try {
    writeFileSync(resolve(imagesDir, filename), buffer);
    return `${PUBLIC_BASE_URL}/images/${filename}`;
  } catch (error) {
    console.error("Error saving image locally:", error);
    return null;
  }
};

export const deleteImageLocal = (filename) => {
  const path = resolve(imagesDir, filename);
  if (existsSync(path)) {
    try {
      unlinkSync(path);
    } catch (error) {
      console.error(`Error deleting image ${filename}:`, error);
    }
  }
};

export { imagesDir };
