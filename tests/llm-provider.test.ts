import { describe, expect, it, vi } from "vitest";
import { callLlmSafely } from "@/modules/language/llm-provider";
import {
  createConfiguredLlmProvider,
  OpenAiCompatibleLlmProvider,
} from "@/modules/language/openai-llm-provider";

describe("OpenAiCompatibleLlmProvider (mocked transport)", () => {
  it("falls back to NullLlmProvider when LLM_API_KEY is absent", () => {
    const prev = process.env.LLM_API_KEY;
    delete process.env.LLM_API_KEY;
    try {
      const { isLiveConfigured } = createConfiguredLlmProvider();
      expect(isLiveConfigured).toBe(false);
    } finally {
      process.env.LLM_API_KEY = prev;
    }
  });

  it("validates structured JSON output, tracks token cost, and masks PII", async () => {
    let capturedBody = "";
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intentHint: "REATTEMPT",
                  detectedLanguage: "hinglish",
                  confidence: 0.91,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 30 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key-not-real",
      model: "gpt-4o-mini",
      fetchFn,
    });

    const result = await callLlmSafely(
      provider,
      "Hi I am Priya Sharma, phone 9876543210, call later please",
      { customerName: "Priya Sharma", customerPhone: "9876543210" },
      { reasonCode: "CUSTOMER_NOT_REACHABLE", language: "en" },
    );

    expect(result.intentHint).toBe("REATTEMPT");
    expect(result.tokensIn).toBe(120);
    expect(result.tokensOut).toBe(30);
    expect(result.estimatedCostInr).toBeGreaterThan(0);
    // Guarantee zero raw PII reached LLM payload
    expect(capturedBody).not.toContain("Priya Sharma");
    expect(capturedBody).not.toContain("9876543210");
  });

  it("retries transient 500 errors and degrades safely on malformed JSON", async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response("err", { status: 500 });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ intentHint: "NOT_VALID" }) } }],
          usage: { prompt_tokens: 50, completion_tokens: 10 },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key",
      maxRetries: 1,
      fetchFn,
    });

    const res = await provider.interpret({
      maskedCustomerText: "unclear message",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      language: "en",
    });

    expect(calls).toBe(2);
    expect(res.intentHint).toBeUndefined(); // Zod rejected invalid intent safely
    expect(res.tokensIn).toBe(50);
  });

  it("degrades safely to deterministic fallback on timeout", async () => {
    const fetchFn = vi.fn(async () => {
      const e = new Error("aborted");
      e.name = "AbortError";
      throw e;
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key",
      maxRetries: 0,
      fetchFn,
    });

    const res = await provider.interpret({
      maskedCustomerText: "hello",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      language: "en",
    });
    expect(res.intentHint).toBeUndefined();
    expect(res.estimatedCostInr).toBe(0);
  });
});
