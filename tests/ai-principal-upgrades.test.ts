import { describe, expect, it, vi } from "vitest";
import { extractTurnSafely } from "@/modules/language/llm-provider";
import { OpenAiCompatibleLlmProvider } from "@/modules/language/openai-llm-provider";
import { resolveBrandTone } from "@/modules/language/playbook-retriever";
import { STATIC_TEMPLATES } from "@/modules/language/templates";

describe("OpenAiCompatibleLlmProvider.extractTurn (untrusted proposals)", () => {
  it("extracts typo/messy address entities, sets reasoning_effort low, and masks PII", async () => {
    let capturedBody = "";
    const fetchFn = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    intentHint: "ADDRESS_UPDATE",
                    detectedLanguage: "en",
                    line1: "House 007",
                    landmark: "Metro Gate 2",
                    pincode: "713203",
                    confidence: 0.94,
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 180, completion_tokens: 45 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    ) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key",
      model: "openai/gpt-oss-20b",
      fetchFn,
    });

    const res = await extractTurnSafely(
      provider,
      "huse number 007, call 9876543210, pincode is 713203",
      { customerPhone: "9876543210" },
      {
        reasonCode: "ADDRESS_ISSUE",
        language: "en",
        currentStatus: "COLLECTING_DETAILS",
        todayIst: "2026-12-26",
      },
    );

    expect(res.line1).toBe("House 007");
    expect(res.pincode).toBe("713203");
    expect(res.tokensIn).toBe(180);
    expect(res.estimatedCostInr).toBeGreaterThan(0);
    expect(capturedBody).toContain('"reasoning_effort":"low"');
    expect(capturedBody).not.toContain("9876543210");
  });

  it("rejects malformed/invalid schema proposals safely (cannot inject OPT_OUT or bad pincode)", async () => {
    const fetchFn = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intentHint: "OPT_OUT", // forbidden in extraction schema
                  pincode: "123",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 10 },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key",
      model: "gpt-4o-mini",
      fetchFn,
    });

    const res = await provider.extractTurn({
      maskedCustomerText: "hello",
      reasonCode: "ADDRESS_ISSUE",
      language: "en",
      currentStatus: "COLLECTING_DETAILS",
      todayIst: "2026-12-26",
    });

    expect(res.intentHint).toBeUndefined();
    expect(res.pincode).toBeUndefined();
  });

  it("degrades safely to empty proposal on transport error", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key",
      fetchFn,
    });
    const res = await extractTurnSafely(
      provider,
      "kal shaam",
      {},
      {
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        language: "hinglish",
        currentStatus: "COLLECTING_DETAILS",
        todayIst: "2026-12-26",
      },
    );
    expect(res.dateIst).toBeUndefined();
    expect(res.estimatedCostInr).toBe(0);
  });
});

describe("resolveBrandTone (single source of truth)", () => {
  it("resolves pilot brands case-insensitively and falls back safely for unknown brands", () => {
    expect(resolveBrandTone("boAt")).toContain("energetic");
    expect(resolveBrandTone("WAKEFIT")).toContain("calm");
    expect(resolveBrandTone("Unknown D2C")).toContain("warm");
  });
});

describe("STATIC_TEMPLATES.askMissingAddress", () => {
  it("asks only for missing house/flat number and adds an example on repeat", () => {
    const first = STATIC_TEMPLATES.askMissingAddress({
      hasLine1: false,
      hasLandmark: true,
      pincode: "560038",
      isRepeat: false,
    }).en;
    const repeat = STATIC_TEMPLATES.askMissingAddress({
      hasLine1: false,
      hasLandmark: true,
      pincode: "560038",
      isRepeat: true,
    }).en;

    expect(first).toContain("house/flat number");
    expect(first).toContain("560038");
    expect(first).not.toContain("landmark");
    expect(repeat).toContain("Flat 4B");
  });
});
