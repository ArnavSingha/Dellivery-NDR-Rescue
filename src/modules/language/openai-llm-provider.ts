import { z } from "zod";
import { logger } from "@/modules/security/logger";
import {
  type LlmInterpretationRequest,
  type LlmInterpretationResult,
  type LlmProvider,
  NullLlmProvider,
} from "./llm-provider";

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

/**
 * Real LLM provider supporting any OpenAI-compatible chat completions endpoint
 * (OpenAI, Gemini OpenAI-compat, Groq, Together, OpenRouter, etc.).
 *
 * Security & reliability invariants:
 * - Only invoked via `callLlmSafely` after fail-closed PII redaction.
 * - Strict Zod validation on JSON output.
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
