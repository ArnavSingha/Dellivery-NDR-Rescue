import { describe, expect, it, vi } from "vitest";
import { POST as evalCreatePost } from "@/app/api/eval/conversations/route";
import { POST as evalMsgPost } from "@/app/api/eval/conversations/[id]/messages/route";
import { TmsClient } from "@/modules/tms/client";
import { TmsError } from "@/modules/tms/errors";
import type { TmsRateLimiter } from "@/modules/tms/rate-limiter";
import type { HttpRequest, HttpResponse } from "@/modules/tms/types";

function makeLimiterMock() {
  const acquire = vi.fn(async () => undefined);
  const tryAcquire = vi.fn(async () => ({ allowed: true, waitMs: 0 }));
  const applyCooldown = vi.fn(async () => undefined);
  const limiter: TmsRateLimiter = { acquire, tryAcquire, applyCooldown };
  return { limiter, acquire, applyCooldown };
}

function makeResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): HttpResponse {
  const normalized = new Map<string, string>(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    status,
    headers: {
      get: (name: string) => normalized.get(name.toLowerCase()) ?? null,
    },
    text: async () => JSON.stringify(body),
  };
}

describe("TmsClient (injectable transport)", () => {
  it("sends Bearer auth and paginates until next_page is null", async () => {
    const { limiter, acquire } = makeLimiterMock();
    const seen: HttpRequest[] = [];

    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: "secret-key-1",
      rateLimiter: limiter,
      sleep: async () => undefined,
      transport: async (req) => {
        seen.push(req);
        if (req.url.includes("page=1")) {
          return makeResponse(200, { next_page: 2, items: [{ id: 1 }] });
        }
        return makeResponse(200, { next_page: null, items: [{ id: 2 }] });
      },
    });

    const pages = await client.listAllNdrPages({ status: "open", perPage: 50 });
    expect(pages).toHaveLength(2);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.headers.Authorization).toBe("Bearer secret-key-1");
    expect(acquire).toHaveBeenCalledTimes(2);
  });

  it("honors 429 Retry-After, applies shared cooldown, and reuses Idempotency-Key", async () => {
    const { limiter, applyCooldown } = makeLimiterMock();
    const sleeps: number[] = [];
    const keys: Array<string | undefined> = [];
    let call = 0;

    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: "secret-key-2",
      rateLimiter: limiter,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      transport: async (req) => {
        call += 1;
        keys.push(req.headers["Idempotency-Key"]);
        if (call === 1) {
          return makeResponse(429, { error: "rate limited" }, { "Retry-After": "2" });
        }
        return makeResponse(200, { ok: true });
      },
    });

    const res = await client.reattempt(
      "AWB123",
      { date: "2026-12-25", slot: "morning" },
      "idem-key-stable-1",
    );
    expect(res.status).toBe(200);
    expect(res.attempts).toBe(2);
    expect(applyCooldown).toHaveBeenCalledWith(expect.any(String), 2000);
    expect(sleeps).toEqual([2000]);
    expect(keys).toEqual(["idem-key-stable-1", "idem-key-stable-1"]);
  });

  it("retries 500 transient errors with exponential backoff and same Idempotency-Key", async () => {
    const { limiter } = makeLimiterMock();
    const sleeps: number[] = [];
    const keys: Array<string | undefined> = [];
    let call = 0;

    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: "secret-key-3",
      rateLimiter: limiter,
      baseBackoffMs: 100,
      maxBackoffMs: 1000,
      random: () => 1, // deterministic upper bound
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      transport: async (req) => {
        call += 1;
        keys.push(req.headers["Idempotency-Key"]);
        if (call <= 2) {
          return makeResponse(500, { error: "boom" });
        }
        return makeResponse(200, { ok: true });
      },
    });

    const res = await client.switchToPrepaid("AWB123", "idem-prepaid-1");
    expect(res.status).toBe(200);
    expect(res.attempts).toBe(3);
    expect(sleeps).toEqual([100, 200]);
    expect(keys).toEqual(["idem-prepaid-1", "idem-prepaid-1", "idem-prepaid-1"]);
  });

  it("classifies POST timeout as ambiguous without blindly re-POSTing", async () => {
    const { limiter } = makeLimiterMock();
    let calls = 0;

    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: "secret-key-4",
      rateLimiter: limiter,
      transport: async () => {
        calls += 1;
        const e = new Error("timeout");
        e.name = "AbortError";
        throw e;
      },
    });

    await expect(
      client.optOut("AWB999", "idem-optout-1"),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TmsError &&
        err.kind === "AMBIGUOUS_TIMEOUT" &&
        err.ambiguous === true,
    );
    expect(calls).toBe(1);
  });

  it("rejects invalid pincodes locally before calling TMS", async () => {
    const { limiter, acquire } = makeLimiterMock();
    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: "secret-key-5",
      rateLimiter: limiter,
      transport: async () => makeResponse(200, {}),
    });

    await expect(client.checkPincode("56003")).rejects.toThrow(
      /exactly 6 numeric digits/,
    );
    expect(acquire).not.toHaveBeenCalled();
  });

  it("refuses writes without Idempotency-Key", async () => {
    const { limiter } = makeLimiterMock();
    const client = new TmsClient({
      baseUrl: "https://mock-tms.test",
      apiKey: "secret-key-6",
      rateLimiter: limiter,
      transport: async () => makeResponse(200, {}),
    });

    await expect(
      client.executeWrite("/v1/shipments/AWB1/opt-out", {}, ""),
    ).rejects.toThrow(/Idempotency-Key is mandatory/);
  });
});

describe("Evaluation route contract gates", () => {
  it("returns 404 when ENABLE_EVAL_ENDPOINTS is not true", async () => {
    const prev = process.env.ENABLE_EVAL_ENDPOINTS;
    process.env.ENABLE_EVAL_ENDPOINTS = "false";
    try {
      const r1 = await evalCreatePost(
        new Request("http://localhost/api/eval/conversations", {
          method: "POST",
          body: JSON.stringify({ awb: "AWB1", tms_api_key: "k1" }),
        }),
      );
      expect(r1.status).toBe(404);

      const r2 = await evalMsgPost(
        new Request("http://localhost/api/eval/conversations/c1/messages", {
          method: "POST",
          body: JSON.stringify({ text: "hello" }),
        }),
        { params: Promise.resolve({ id: "c1" }) },
      );
      expect(r2.status).toBe(404);
    } finally {
      process.env.ENABLE_EVAL_ENDPOINTS = prev;
    }
  });

  it("validates payload and rejects malformed requests without leaking credentials when enabled", async () => {
    const prev = process.env.ENABLE_EVAL_ENDPOINTS;
    process.env.ENABLE_EVAL_ENDPOINTS = "true";
    try {
      const bad = await evalCreatePost(
        new Request("http://localhost/api/eval/conversations", {
          method: "POST",
          body: JSON.stringify({ awb: "AWB1" }),
        }),
      );
      expect(bad.status).toBe(400);
      const badJson = await evalCreatePost(
        new Request("http://localhost/api/eval/conversations", {
          method: "POST",
          body: "not-json",
        }),
      );
      expect(badJson.status).toBe(400);
      const badBody = await bad.text();
      expect(badBody).not.toContain("tms_api_key");
    } finally {
      process.env.ENABLE_EVAL_ENDPOINTS = prev;
    }
  });
});
