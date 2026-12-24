import { z } from "zod";

const Base64Key32 = z
  .string()
  .min(1)
  .refine(
    (val) => {
      try {
        return Buffer.from(val, "base64").length === 32;
      } catch {
        return false;
      }
    },
    { message: "Must be a valid base64-encoded 32-byte key" },
  );

export const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().url().startsWith("postgres"),
  PILOT_DATA_DIR: z.string().min(1).optional(),
  TMS_BASE_URL: z
    .string()
    .url()
    .default("https://d2fx6o52qv8n2b.cloudfront.net"),
  TMS_RATE_LIMIT_MAX_PER_MIN: z.coerce.number().int().min(1).max(30).default(30),
  TMS_RATE_LIMIT_SUSTAINED_PER_MIN: z.coerce
    .number()
    .int()
    .min(1)
    .max(30)
    .default(25),
  CREDENTIAL_ENCRYPTION_KEY: Base64Key32,
  PII_HASH_PEPPER: Base64Key32,
  ENABLE_EVAL_ENDPOINTS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  TZ: z.string().default("Asia/Kolkata"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function parseServerEnv(
  source: Record<string, string | undefined>,
): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${details}`);
  }
  return result.data;
}

export function getServerEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = parseServerEnv(process.env);
  }
  return cachedEnv;
}

export function isEvalEndpointsEnabled(): boolean {
  return process.env.ENABLE_EVAL_ENDPOINTS === "true";
}

export function resetServerEnvCacheForTests(): void {
  cachedEnv = null;
}
