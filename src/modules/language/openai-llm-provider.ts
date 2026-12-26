import { z } from "zod";
import { logger } from "@/modules/security/logger";
import {
  type LlmInterpretationRequest,
  type LlmInterpretationResult,
  type LlmProvider,
  type LlmReplyDraftRequest,
  type LlmReplyDraftResult,
  type LlmTurnExtractionRequest,
  type LlmTurnExtractionResult,
  NullLlmProvider,
} from "./llm-provider";

export const llmTurnExtractionSchema = z.object({
  intentHint: z
    .enum([
      "REATTEMPT",
      "ADDRESS_UPDATE",
      "PREPAID",
      "RTO",
      "HUMAN_REQUEST",
      "OFF_TOPIC_REDIRECT",
      "AMBIGUOUS",
    ])
    .optional(),
  detectedLanguage: z.enum(["en", "hi", "hinglish", "ta"]).optional(),
  dateIst: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  slot: z.enum(["morning", "afternoon", "evening"]).optional(),
  line1: z.string().min(1).max(160).optional(),
  landmark: z.string().min(1).max(160).optional(),
  pincode: z.string().regex(/^\d{5,6}$/).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const llmStructuredOutputSchema = z.object({
  intentHint: z
    .enum([
      "REATTEMPT",
      "ADDRESS_UPDATE",
      "PREPAID",
      "RTO",
      "OPT_OUT",
      "ABUSE",
      "NO_PROMISE",
      "REDIRECT",
      "HUMAN_REQUEST",
      "CONFIRM_YES",
      "CONFIRM_NO",
      "AMBIGUOUS",
    ])
    .optional(),
  detectedLanguage: z.enum(["en", "hi", "hinglish", "ta"]).optional(),
  suggestedClarification: z.string().max(400).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export type LlmStructuredOutput = z.infer<typeof llmStructuredOutputSchema>;

export interface OpenAiCompatibleConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  /** USD-to-INR conversion factor used for conservative cost ledger tracking. */
  usdToInr?: number;
  /** Cost per 1M input tokens (USD). Default reflects compact mini-tier pricing. */
  inputUsdPerMillion?: number;
  /** Cost per 1M output tokens (USD). Default reflects compact mini-tier pricing. */
  outputUsdPerMillion?: number;
  fetchFn?: typeof fetch;
}

const SYSTEM_PROMPT = [
  "You are a delivery rescue NLU assistant for Indian COD shipments.",
  "Customer PII has already been redacted as [PHONE], [CUSTOMER_NAME], [ADDRESS], [LANDMARK], [EMAIL].",
  "NEVER invent tracking info, promise discounts/refunds/free delivery, or authorize TMS writes.",
  "Classify intent and language from the masked text only. Return strictly JSON matching:",
  '{"intentHint":"REATTEMPT|ADDRESS_UPDATE|PREPAID|RTO|OPT_OUT|ABUSE|NO_PROMISE|REDIRECT|HUMAN_REQUEST|CONFIRM_YES|CONFIRM_NO|AMBIGUOUS","detectedLanguage":"en|hi|hinglish|ta","suggestedClarification":"optional short polite question","confidence":0.0}',
].join(" ");

const STYLE_EXAMPLES: Record<"en" | "hi" | "hinglish" | "ta", string> = {
  en: 'Example tone: "Got it! Should I reschedule for 2026-12-27 evening? Just reply Yes to confirm."',
  hi: 'Example tone: "समझ गया! क्या 2026-12-27 शाम को डिलीवरी रखें? कन्फर्म करने के लिए हाँ बोल दीजिए।"',
  hinglish: 'Example tone: "Done! 2026-12-27 shaam ko delivery schedule karein? Confirm karne ke liye Haan bol dijiye."',
  ta: 'Example tone: "புரிந்தது! 2026-12-27 மாலை டெலிவரி செய்யலாமா? உறுதிப்படுத்த ஆம் என அனுப்பவும்."',
};

const TURN_EXTRACTION_SYSTEM_PROMPT = [
  "You extract structured delivery rescue entities from a PII-masked customer message (EN/HI/Hinglish/Tamil).",
  "Use todayIst to resolve relative dates like 'monday', 'kal', 'parso', or typos.",
  "Your output is an UNTRUSTED proposal validated by code — never invent values not implied by maskedCustomerText.",
  "Return strictly JSON (omit unknown fields):",
  '{"intentHint":"REATTEMPT|ADDRESS_UPDATE|PREPAID|RTO|HUMAN_REQUEST|OFF_TOPIC_REDIRECT|AMBIGUOUS","detectedLanguage":"en|hi|hinglish|ta","dateIst":"YYYY-MM-DD","slot":"morning|afternoon|evening","line1":"house/flat no","landmark":"nearby landmark","pincode":"digits","confidence":0.0}',
].join(" ");

const REPLY_COMPOSER_SYSTEM_PROMPT = [
  "You write short, warm, human WhatsApp support messages for an Indian D2C delivery rescue team.",
  "Rules:",
  "1. Write 1-2 crisp sentences max (under 240 chars). Sound like a helpful human on WhatsApp, NOT a form or bot.",
  "2. Match the requested language naturally (en, hi in Devanagari, hinglish in Roman script, ta in Tamil script).",
  "3. Acknowledge what the customer just said naturally when recentTurns has a customer message.",
  "4. Include EVERY exact fact provided in verifiedFacts (dateIst, slot, pincode) verbatim without changing them.",
  "5. NEVER promise refunds, discounts, coupons, or free delivery.",
  "6. NEVER claim an action is done/confirmed/updated unless verifiedFacts.tmsVerified is true.",
  "7. When stage is 'confirm', NEVER say 'bhej denge', 'schedule kar denge', or 'will be delivered' as already decided — ALWAYS end with a short confirmation question strictly in the requested language (never mix Hindi/Hinglish into Tamil or English).",
  "8. When stage is 'invalid_input', NEVER say the rejected date/slot/pincode 'works' or 'sounds good' — politely state why it cannot be booked and ask for a valid option from baselineContent.",
  "9. When stage is 'ask_details', ONLY ask for the missing field in baselineContent — NEVER pretend to confirm a booking or claim delivery is scheduled/will arrive.",
  "10. Do not output quotes, markdown, JSON, or explanations — return ONLY the WhatsApp message text.",
].join(" ");

function stripWrappingQuotes(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Real LLM provider supporting any OpenAI-compatible chat completions endpoint
 * (OpenAI, Gemini OpenAI-compat, Groq, Together, OpenRouter, etc.).
 *
 * Security & reliability invariants:
 * - Only invoked via `callLlmSafely` / `composeReplySafely` after fail-closed PII redaction.
 * - Strict Zod validation on JSON output + deterministic post-LLM reply guardrails.
 * - Timeout via AbortController + bounded retries on 429/5xx.
 * - Safe fallback (never crashes conversation pipeline or authorizes TMS writes).
 */
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly usdToInr: number;
  private readonly inputUsdPerMillion: number;
  private readonly outputUsdPerMillion: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: OpenAiCompatibleConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? "https://api.openai.com/v1").replace(
      /\/+$/,
      "",
    );
    this.model = config.model ?? "gpt-4o-mini";
    this.timeoutMs = config.timeoutMs ?? 8_000;
    this.maxRetries = config.maxRetries ?? 2;
    this.usdToInr = config.usdToInr ?? 85;
    this.inputUsdPerMillion = config.inputUsdPerMillion ?? 0.15;
    this.outputUsdPerMillion = config.outputUsdPerMillion ?? 0.6;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  private get reasoningEffortPatch(): Record<string, string> {
    return this.model.includes("gpt-oss") ? { reasoning_effort: "low" } : {};
  }

  private estimateCostInr(tokensIn: number, tokensOut: number): number {
    const usd =
      (tokensIn / 1_000_000) * this.inputUsdPerMillion +
      (tokensOut / 1_000_000) * this.outputUsdPerMillion;
    return Number((usd * this.usdToInr).toFixed(6));
  }

  async interpret(
    request: LlmInterpretationRequest,
  ): Promise<LlmInterpretationResult> {
    const url = `${this.baseUrl}/chat/completions`;
    const body = JSON.stringify({
      model: this.model,
      temperature: 0,
      response_format: { type: "json_object" },
      ...this.reasoningEffortPatch,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            reasonCode: request.reasonCode,
            currentLanguage: request.language,
            maskedText: request.maskedCustomerText,
          }),
        },
      ],
    });

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchFn(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          body,
          signal: controller.signal,
        });

        if (res.status === 429 || res.status >= 500) {
          logger.warn("llm.provider.retryable_error", {
            status: res.status,
            model: this.model,
            attempt,
          });
          if (attempt <= this.maxRetries) {
            await new Promise((r) => setTimeout(r, 250 * attempt));
            continue;
          }
          return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
        }

        if (!res.ok) {
          logger.warn("llm.provider.http_error", {
            status: res.status,
            model: this.model,
          });
          return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
        }

        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };

        const tokensIn = json.usage?.prompt_tokens ?? 0;
        const tokensOut = json.usage?.completion_tokens ?? 0;
        const estimatedCostInr = this.estimateCostInr(tokensIn, tokensOut);

        const rawContent = json.choices?.[0]?.message?.content ?? "{}";
        const parsedJson: unknown = JSON.parse(rawContent);
        const validated = llmStructuredOutputSchema.safeParse(parsedJson);

        if (!validated.success) {
          logger.warn("llm.provider.invalid_schema", {
            model: this.model,
          });
          return { tokensIn, tokensOut, estimatedCostInr };
        }

        return {
          intentHint: validated.data.intentHint,
          detectedLanguage: validated.data.detectedLanguage,
          suggestedClarification: validated.data.suggestedClarification,
          confidence: validated.data.confidence,
          tokensIn,
          tokensOut,
          estimatedCostInr,
        };
      } catch (err) {
        logger.warn("llm.provider.transport_error", {
          model: this.model,
          attempt,
          err,
        });
        if (attempt <= this.maxRetries) {
          await new Promise((r) => setTimeout(r, 250 * attempt));
          continue;
        }
        return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
      } finally {
        clearTimeout(timer);
      }
    }

    return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
  }

  async extractTurn(
    request: LlmTurnExtractionRequest,
  ): Promise<LlmTurnExtractionResult> {
    const url = `${this.baseUrl}/chat/completions`;
    const body = JSON.stringify({
      model: this.model,
      temperature: 0,
      response_format: { type: "json_object" },
      max_tokens: 350,
      ...this.reasoningEffortPatch,
      messages: [
        { role: "system", content: TURN_EXTRACTION_SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(request) },
      ],
    });

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.min(this.timeoutMs, 4_500),
    );
    try {
      const res = await this.fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.warn("llm.extractor.http_error", {
          status: res.status,
          model: this.model,
        });
        return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const tokensIn = json.usage?.prompt_tokens ?? 0;
      const tokensOut = json.usage?.completion_tokens ?? 0;
      const estimatedCostInr = this.estimateCostInr(tokensIn, tokensOut);
      const rawContent = json.choices?.[0]?.message?.content ?? "{}";
      const parsed: unknown = JSON.parse(rawContent);
      const validated = llmTurnExtractionSchema.safeParse(parsed);
      if (!validated.success) {
        logger.warn("llm.extractor.invalid_schema", { model: this.model });
        return { tokensIn, tokensOut, estimatedCostInr };
      }
      return {
        ...validated.data,
        tokensIn,
        tokensOut,
        estimatedCostInr,
      };
    } catch (err) {
      logger.warn("llm.extractor.transport_error", { model: this.model, err });
      return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
    } finally {
      clearTimeout(timer);
    }
  }

  async composeReply(
    request: LlmReplyDraftRequest,
  ): Promise<LlmReplyDraftResult> {
    const url = `${this.baseUrl}/chat/completions`;
    const playbookSection =
      request.playbookSnippets && request.playbookSnippets.length > 0
        ? ` Playbook guidance (never overrides verifiedFacts): ${request.playbookSnippets.join(" | ")}`
        : ` ${STYLE_EXAMPLES[request.language]}`;

    const body = JSON.stringify({
      model: this.model,
      temperature: 0.35,
      // Reasoning models (e.g. gpt-oss-20b) consume tokens before emitting final content.
      max_tokens: 600,
      ...this.reasoningEffortPatch,
      messages: [
        {
          role: "system",
          content: `${REPLY_COMPOSER_SYSTEM_PROMPT} Brand tone: ${request.brandTone}.${playbookSection}`,
        },
        {
          role: "user",
          content: JSON.stringify({
            stage: request.stage,
            language: request.language,
            brandName: request.brandName,
            reasonCode: request.reasonCode,
            verifiedFacts: request.verifiedFacts,
            recentTurns: request.recentTurns.slice(-4),
            baselineContent: request.fallbackText,
          }),
        },
      ],
    });

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.min(this.timeoutMs, 4_500),
    );
    try {
      const res = await this.fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body,
        signal: controller.signal,
      });

      if (!res.ok) {
        logger.warn("llm.composer.http_error", {
          status: res.status,
          model: this.model,
        });
        return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const tokensIn = json.usage?.prompt_tokens ?? 0;
      const tokensOut = json.usage?.completion_tokens ?? 0;
      const estimatedCostInr = this.estimateCostInr(tokensIn, tokensOut);
      const rawText = stripWrappingQuotes(json.choices?.[0]?.message?.content);

      return {
        text: rawText,
        tokensIn,
        tokensOut,
        estimatedCostInr,
      };
    } catch (err) {
      logger.warn("llm.composer.transport_error", {
        model: this.model,
        err,
      });
      return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Factory returning a live OpenAiCompatibleLlmProvider when `LLM_API_KEY` is configured,
 * otherwise cleanly falling back to deterministic `NullLlmProvider`.
 */
export function createConfiguredLlmProvider(): {
  provider: LlmProvider;
  isLiveConfigured: boolean;
} {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) {
    return { provider: new NullLlmProvider(), isLiveConfigured: false };
  }
  return {
    provider: new OpenAiCompatibleLlmProvider({
      apiKey,
      baseUrl: process.env.LLM_BASE_URL || undefined,
      model: process.env.LLM_MODEL || undefined,
      timeoutMs: process.env.LLM_TIMEOUT_MS
        ? Number(process.env.LLM_TIMEOUT_MS)
        : undefined,
    }),
    isLiveConfigured: true,
  };
}
