import type { PrismaClient } from "@prisma/client";

export interface RateLimitConfig {
  /** Hard ceiling per API key per minute (TMS limit is 30). */
  maxPerMinute: number;
  /** Target sustained refill rate per minute (aim for 25). */
  sustainedPerMinute: number;
  /** Max burst tokens available in bucket. */
  capacity: number;
}

export const DEFAULT_RATE_LIMIT_CONFIG: RateLimitConfig = {
  maxPerMinute: 30,
  sustainedPerMinute: 25,
  capacity: 25,
};

export interface AcquireResult {
  allowed: boolean;
  waitMs: number;
}

export interface TmsRateLimiter {
  tryAcquire(keyHash: string): Promise<AcquireResult>;
  acquire(keyHash: string, maxWaitMs?: number): Promise<void>;
  applyCooldown(keyHash: string, retryAfterMs: number): Promise<void>;
}

/**
 * Shared PostgreSQL-backed token-bucket rate limiter.
 * Safe across Next.js app processes and background workers because state lives
 * in `TmsRateLimitBucket` and updates run under `SELECT ... FOR UPDATE`.
 */
export class PostgresTmsRateLimiter implements TmsRateLimiter {
  private readonly prisma: PrismaClient;
  private readonly config: RateLimitConfig;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;

  constructor(
    prisma: PrismaClient,
    config: Partial<RateLimitConfig> = {},
    deps?: {
      sleep?: (ms: number) => Promise<void>;
      now?: () => Date;
    },
  ) {
    this.prisma = prisma;
    const sustained = Math.min(
      config.sustainedPerMinute ?? DEFAULT_RATE_LIMIT_CONFIG.sustainedPerMinute,
      config.maxPerMinute ?? DEFAULT_RATE_LIMIT_CONFIG.maxPerMinute,
    );
    this.config = {
      maxPerMinute: config.maxPerMinute ?? DEFAULT_RATE_LIMIT_CONFIG.maxPerMinute,
      sustainedPerMinute: sustained,
      capacity: Math.min(
        config.capacity ?? sustained,
        config.maxPerMinute ?? DEFAULT_RATE_LIMIT_CONFIG.maxPerMinute,
      ),
    };
    this.sleep =
      deps?.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = deps?.now ?? (() => new Date());
  }

  async tryAcquire(keyHash: string): Promise<AcquireResult> {
    const current = this.now();
    const refillPerMs = this.config.sustainedPerMinute / 60_000;

    return this.prisma.$transaction(async (tx) => {
      // Ensure bucket row exists atomically
      await tx.$executeRaw`
        INSERT INTO "TmsRateLimitBucket" ("keyHash", "tokens", "lastRefillAt", "updatedAt")
        VALUES (${keyHash}, ${this.config.capacity}, ${current}, ${current})
        ON CONFLICT ("keyHash") DO NOTHING
      `;

      const rows = await tx.$queryRaw<
        Array<{
          tokens: number;
          lastRefillAt: Date;
          cooldownUntil: Date | null;
        }>
      >`
        SELECT "tokens", "lastRefillAt", "cooldownUntil"
        FROM "TmsRateLimitBucket"
        WHERE "keyHash" = ${keyHash}
        FOR UPDATE
      `;

      const row = rows[0];
      if (!row) {
        return { allowed: false, waitMs: 500 };
      }

      // Honor active 429 Retry-After cooldown first
      if (row.cooldownUntil && row.cooldownUntil.getTime() > current.getTime()) {
        return {
          allowed: false,
          waitMs: row.cooldownUntil.getTime() - current.getTime(),
        };
      }

      const elapsedMs = Math.max(
        0,
        current.getTime() - row.lastRefillAt.getTime(),
      );
      const refilled = Math.min(
        this.config.capacity,
        row.tokens + elapsedMs * refillPerMs,
      );

      if (refilled >= 1) {
        const remaining = refilled - 1;
        await tx.$executeRaw`
          UPDATE "TmsRateLimitBucket"
          SET "tokens" = ${remaining},
              "lastRefillAt" = ${current},
              "cooldownUntil" = NULL,
              "updatedAt" = ${current}
          WHERE "keyHash" = ${keyHash}
        `;
        return { allowed: true, waitMs: 0 };
      }

      const deficit = 1 - refilled;
      const waitMs = Math.max(100, Math.ceil(deficit / refillPerMs));

      await tx.$executeRaw`
        UPDATE "TmsRateLimitBucket"
        SET "tokens" = ${refilled},
            "lastRefillAt" = ${current},
            "updatedAt" = ${current}
        WHERE "keyHash" = ${keyHash}
      `;

      return { allowed: false, waitMs };
    });
  }

  async acquire(keyHash: string, maxWaitMs = 30_000): Promise<void> {
    const deadline = this.now().getTime() + maxWaitMs;
    while (true) {
      const result = await this.tryAcquire(keyHash);
      if (result.allowed) return;
      const remaining = deadline - this.now().getTime();
      if (remaining <= 0) {
        throw new Error(
          `Rate limit wait budget exceeded (${maxWaitMs}ms) for key bucket`,
        );
      }
      await this.sleep(Math.min(result.waitMs, remaining));
    }
  }

  async applyCooldown(keyHash: string, retryAfterMs: number): Promise<void> {
    const current = this.now();
    const cooldownUntil = new Date(current.getTime() + Math.max(0, retryAfterMs));

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "TmsRateLimitBucket" ("keyHash", "tokens", "lastRefillAt", "cooldownUntil", "updatedAt")
        VALUES (${keyHash}, 0, ${cooldownUntil}, ${cooldownUntil}, ${current})
        ON CONFLICT ("keyHash") DO UPDATE
        SET "cooldownUntil" = GREATEST(COALESCE("TmsRateLimitBucket"."cooldownUntil", ${cooldownUntil}), ${cooldownUntil}),
            "tokens" = 0,
            "lastRefillAt" = GREATEST(COALESCE("TmsRateLimitBucket"."lastRefillAt", ${cooldownUntil}), ${cooldownUntil}),
            "updatedAt" = ${current}
      `;
    });
  }
}
