import { describe, expect, it, vi } from "vitest";
import { detectLanguageFromText } from "@/modules/language/detector";
import { extractTargetDateIst } from "@/modules/policy/validators";
import {
  type LlmReplyDraftRequest,
  validateComposedReply,
} from "@/modules/language/llm-provider";
import { OpenAiCompatibleLlmProvider } from "@/modules/language/openai-llm-provider";
import { LocalPlaybookRetriever } from "@/modules/language/playbook-retriever";

const baseRequest: LlmReplyDraftRequest = {
  stage: "confirm",
  language: "hinglish",
  brandName: "boAt",
  brandTone: "friendly, energetic, concise WhatsApp",
  reasonCode: "CUSTOMER_NOT_REACHABLE",
  recentTurns: [
    { role: "customer", maskedText: "Sorry meeting mein tha, kal shaam bhej do" },
  ],
  verifiedFacts: {
    dateIst: "2026-12-27",
    slot: "evening",
    codAmount: 899,
    itemName: "Wireless earbuds",
    tmsVerified: false,
    action: "REATTEMPT",
  },
  fallbackText:
    "Done! Delivery 2026-12-27 (shaam) ke liye schedule karein? Confirm karne ke liye Haan bol dijiye.",
};

describe("LocalPlaybookRetriever", () => {
  it("returns up to 3 relevant snippets prioritized by brand, stage, reason, and language", async () => {
    const retriever = new LocalPlaybookRetriever();
    const snippets = await retriever.retrieve({
      brandName: "boAt",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      language: "hinglish",
      stage: "confirm",
    });

    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets.length).toBeLessThanOrEqual(3);
    expect(snippets.some((s) => s.id === "brand-boat")).toBe(true);
    expect(snippets.some((s) => s.kind === "example")).toBe(true);
    expect(snippets.some((s) => s.kind === "policy")).toBe(true);
  });

  it("never contains positive discount/refund promises in any playbook snippet", async () => {
    const retriever = new LocalPlaybookRetriever();
    const snippets = await retriever.retrieve({
      brandName: "Mamaearth",
      reasonCode: "COD_NOT_READY",
      language: "en",
      stage: "no_promise",
    });

    for (const s of snippets) {
      expect(s.text).not.toMatch(/we(?:'ll| will) give (?:a )?(?:refund|discount)/i);
    }
  });
});

describe("validateComposedReply safety guardrail", () => {
  it("rejects confirmation drafts that sound already done or omit confirmation ask", () => {
    const bad =
      "Sure! 2026-12-27 shaam ko Wireless earbuds (COD ₹899) ke liye re-attempt bhej denge. Let me know if anything changes.";
    expect(validateComposedReply(bad, baseRequest)).toBeNull();
  });

  it("accepts a warm Hinglish confirmation draft containing exact date and confirm ask", () => {
    const good =
      "Koi baat nahi! 2026-12-27 shaam ko Wireless earbuds deliver karein? Confirm karne ke liye Haan bol dein.";
    expect(validateComposedReply(good, baseRequest)).toBe(good);
  });

  it("rejects false success claims when tmsVerified is false", () => {
    const fakeSuccess =
      "Confirmed! Your delivery has been rescheduled for 2026-12-27 evening.";
    expect(
      validateComposedReply(fakeSuccess, {
        ...baseRequest,
        stage: "ask_details",
        verifiedFacts: { ...baseRequest.verifiedFacts, tmsVerified: false },
      }),
    ).toBeNull();
  });

  it("rejects positive refund/discount promises but allows honest refusals", () => {
    const promise =
      "Sorry for the trouble! We'll give you a discount on this order.";
    expect(
      validateComposedReply(promise, {
        ...baseRequest,
        stage: "no_promise",
        verifiedFacts: { tmsVerified: false },
      }),
    ).toBeNull();

    const honestRefusal =
      "Sorry, I can't offer discounts or refunds. Would you like to reschedule delivery or return the order?";
    expect(
      validateComposedReply(honestRefusal, {
        ...baseRequest,
        stage: "no_promise",
        verifiedFacts: { tmsVerified: false },
      }),
    ).toBe(honestRefusal);
  });

  it("rejects drafts missing verified pincode or dateIst", () => {
    const missingPin = "Got it! Should I update your new address now? Reply Yes to confirm.";
    expect(
      validateComposedReply(missingPin, {
        ...baseRequest,
        verifiedFacts: {
          pincode: "560038",
          tmsVerified: false,
          action: "ADDRESS_UPDATE",
        },
      }),
    ).toBeNull();
  });

  it("rejects 'will arrive' / 'all set' hallucinations when tmsVerified is false", () => {
    expect(
      validateComposedReply(
        "Great! Your Orthopedic Pillow will arrive on 2026-12-29 morning. COD is ₹999.",
        {
          ...baseRequest,
          stage: "ask_details",
          verifiedFacts: { tmsVerified: false },
        },
      ),
    ).toBeNull();
    expect(
      validateComposedReply("All set for 2026-12-29 morning!", {
        ...baseRequest,
        stage: "ask_details",
        verifiedFacts: { tmsVerified: false },
      }),
    ).toBeNull();
  });

  it("rejects fake confirmation questions while still in ask_details stage", () => {
    expect(
      validateComposedReply(
        "Sure! Your Orthopedic Pillow will be delivered on 2026-12-29 morning. Is this okay?",
        {
          ...baseRequest,
          stage: "ask_details",
          verifiedFacts: { tmsVerified: false },
        },
      ),
    ).toBeNull();
  });
});

describe("OpenAiCompatibleLlmProvider.composeReply", () => {
  it("passes playbook snippets, sets reasoning_effort low for gpt-oss, and strips wrapping quotes", async () => {
    let capturedBody = "";
    const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '"Koi baat nahi! 2026-12-27 shaam ko delivery schedule karein? Confirm karne ke liye Haan bol dein."',
              },
            },
          ],
          usage: { prompt_tokens: 300, completion_tokens: 55 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: "mock-key",
      model: "openai/gpt-oss-20b",
      fetchFn,
    });

    const res = await provider.composeReply({
      ...baseRequest,
      playbookSnippets: ["Voice: energetic, crisp WhatsApp."],
    });

    expect(res.text).toBe(
      "Koi baat nahi! 2026-12-27 shaam ko delivery schedule karein? Confirm karne ke liye Haan bol dein.",
    );
    expect(capturedBody).toContain('"reasoning_effort":"low"');
    expect(capturedBody).toContain("Voice: energetic, crisp WhatsApp.");
  });
});

describe("detectLanguageFromText precision", () => {
  it("does not falsely switch pure English sentences containing weak overlap words", () => {
    expect(detectLanguageFromText("pass me the details", "en").language).toBe("en");
    expect(detectLanguageFromText("hi do this to me", "en").language).toBe("en");
  });

  it("still accurately detects authentic Hinglish messages", () => {
    expect(detectLanguageFromText("kal shaam bhej do", "en").language).toBe(
      "hinglish",
    );
  });

  it("parses ISO dates copy-pasted with Unicode non-breaking hyphens (U+2011)", () => {
    expect(
      extractTargetDateIst("2026\u201112\u201129", new Date("2026-12-26T10:00:00Z")),
    ).toBe("2026-12-29");
    expect(
      validateComposedReply(
        "Got it! Should I reschedule for 2026\u201112\u201129 afternoon? Reply Yes to confirm.",
        {
          ...baseRequest,
          stage: "confirm",
          verifiedFacts: { dateIst: "2026-12-29", slot: "afternoon", tmsVerified: false },
        },
      ),
    ).toBe(
      "Got it! Should I reschedule for 2026-12-29 afternoon? Reply Yes to confirm.",
    );
  });
});
