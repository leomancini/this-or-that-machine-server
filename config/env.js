import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  APP_API_KEY: z.string(),
  ANTHROPIC_API_KEY: z.string(),
  UNSPLASH_ACCESS_KEY: z.string(),
  LOGO_DEV_PUBLISHABLE_KEY: z.string(),
  LOGO_DEV_SECRET_KEY: z.string(),
  SPOTIFY_CLIENT_ID: z.string(),
  SPOTIFY_CLIENT_SECRET: z.string(),
  IMAGE_SIZE: z.string().transform(Number),
  DATA_DIR: z.string().default("./data"),
  PUBLIC_BASE_URL: z.string().default("http://localhost:3108")
});

let parsedEnv;
try {
  parsedEnv = envSchema.parse(process.env);
} catch (error) {
  console.error("❌ Invalid environment variables:", error.issues);
  process.exit(1);
}

export const {
  APP_API_KEY,
  ANTHROPIC_API_KEY,
  UNSPLASH_ACCESS_KEY,
  LOGO_DEV_PUBLISHABLE_KEY,
  LOGO_DEV_SECRET_KEY,
  SPOTIFY_CLIENT_ID,
  SPOTIFY_CLIENT_SECRET,
  IMAGE_SIZE,
  DATA_DIR,
  PUBLIC_BASE_URL
} = parsedEnv;
