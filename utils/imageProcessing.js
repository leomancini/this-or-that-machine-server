import sharp from "sharp";
import fetch from "node-fetch";
import { AbortController } from "node-abort-controller";
import { IMAGE_SIZE } from "../config/env.js";

export const processImage = async (imageUrl, source = "wikipedia") => {
  try {
    // Determine resize strategy based on source
    const isWikipedia = source === "wikipedia";
    const fitStrategy = isWikipedia ? "contain" : "cover";
    const background = isWikipedia
      ? { r: 255, g: 255, b: 255, alpha: 1 }
      : { r: 0, g: 0, b: 0, alpha: 1 };

    // Handle data URLs from text image generation
    if (imageUrl.startsWith("data:image/")) {
      // Extract the base64 data
      const base64Data = imageUrl.split(",")[1];
      const buffer = Buffer.from(base64Data, "base64");

      // Process image with sharp
      const processedBuffer = await sharp(buffer)
        .resize(768, 768, {
          fit: fitStrategy,
          position: "center",
          background
        })
        .extend({
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          background
        })
        .png({ quality: 100 })
        .toBuffer();

      return processedBuffer;
    }

    // Handle regular URLs
    // Ensure URL is absolute
    const absoluteUrl = imageUrl.startsWith("//")
      ? `https:${imageUrl}`
      : imageUrl;

    const fetchWithTimeout = async (url) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        return await fetch(url, {
          signal: controller.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"
          }
        });
      } finally {
        clearTimeout(timeout);
      }
    };

    let response = await fetchWithTimeout(absoluteUrl);

    // Wikipedia rejects thumbnail requests larger than source (HTTP 400).
    // Fall back to the original (un-thumbed) URL.
    if (
      !response.ok &&
      response.status === 400 &&
      absoluteUrl.includes("/thumb/")
    ) {
      const originalUrl = absoluteUrl
        .replace("/thumb/", "/")
        .replace(/\/\d+px-[^/]+$/, "");
      if (originalUrl !== absoluteUrl) {
        response = await fetchWithTimeout(originalUrl);
      }
    }

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const buffer = await response.buffer();

    // Check if the content is SVG or XML
    const contentType = response.headers.get("content-type");
    if (
      contentType &&
      (contentType.includes("svg") || contentType.includes("xml"))
    ) {
      console.log("Skipping SVG/XML image:", imageUrl);
      return null;
    }

    // Process image with sharp
    const processedBuffer = await sharp(buffer)
      .resize(768, 768, {
        fit: fitStrategy,
        position: "center",
        background
      })
      .extend({
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        background
      })
      .png({ quality: 100 })
      .toBuffer();

    return processedBuffer;
  } catch (error) {
    console.error("Error processing image:", error);
    return null;
  }
};
