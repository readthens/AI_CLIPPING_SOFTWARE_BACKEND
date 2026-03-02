import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const TRUE_VALUES = new Set(["1", "true", "yes", "y", "on"]);
const FALSE_VALUES = new Set(["0", "false", "no", "n", "off"]);

export function parseBooleanEnvValue(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return value;

  const normalized = value.trim().toLowerCase();
  if (TRUE_VALUES.has(normalized)) return true;
  if (FALSE_VALUES.has(normalized)) return false;
  return value;
}

const booleanFromEnv = z.preprocess(parseBooleanEnvValue, z.boolean());

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.string().url().default("http://localhost:3000"),
  API_URL: z.string().url().default("http://localhost:4000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default("redis://127.0.0.1:6379"),
  CLERK_JWKS_URL: z.string().url().optional(),
  CLERK_JWT_AUDIENCE: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_STARTER_MONTHLY_PRICE_ID: z.string().optional(),
  STRIPE_STARTER_ANNUAL_PRICE_ID: z.string().optional(),
  STRIPE_PRO_MONTHLY_PRICE_ID: z.string().optional(),
  STRIPE_PRO_ANNUAL_PRICE_ID: z.string().optional(),
  STRIPE_BUSINESS_MONTHLY_PRICE_ID: z.string().optional(),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  PUBLIC_STORAGE_BASE_URL: z.string().url().optional(),
  YOUTUBE_CLIENT_ID: z.string().optional(),
  YOUTUBE_CLIENT_SECRET: z.string().optional(),
  YOUTUBE_API_KEY: z.string().optional(),
  INSTAGRAM_GRAPH_VERSION: z.string().default("v21.0"),
  TREND_INGESTION_ENABLED: booleanFromEnv.default(true),
  TREND_REFRESH_MINUTES: z.coerce.number().int().positive().default(360),
  GCASH_QR_STATIC_URL: z.string().url().optional(),
  OWNER_EMAIL: z.string().email().optional(),
  TRIAL_CREDITS: z.coerce.number().int().min(0).default(60),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(4096),
});

export const env = envSchema.parse(process.env);

export const isProduction = env.NODE_ENV === "production";
