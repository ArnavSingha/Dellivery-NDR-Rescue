import {
  type KnownPiiContext,
  redactPiiForLlm,
} from "@/modules/security/pii-redactor";

export interface LlmInterpretationRequest {
  maskedCustomerText: string;
  reasonCode: string;
  language: string;
}

export interface LlmInterpretationResult {
  intentHint?: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
}

/**
 * Abstraction for optional LLM natural-language interpretation.
 * Deterministic authorization, consent, STOP/abuse, and policy rules
 * are ALWAYS enforced in code — never delegated to an LLM.
 */
export interface LlmProvider {
  interpret(request: LlmInterpretationRequest): Promise<LlmInterpretationResult>;
}

/**
 * Default deterministic fallback provider (zero LLM cost, zero external egress).
 */
export class NullLlmProvider implements LlmProvider {
  async interpret(): Promise<LlmInterpretationResult> {
    return {
      intentHint: undefined,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostInr: 0,
    };
  }
}

/**
 * Mandatory PII-safe wrapper around any LlmProvider.
 * Fails closed: if redaction throws PiiRedactionError, the LLM is NEVER called.
 */
export async function callLlmSafely(
  provider: LlmProvider,
  rawText: string,
  piiContext: KnownPiiContext,
  meta: { reasonCode: string; language: string },
): Promise<LlmInterpretationResult> {
  const { maskedText } = redactPiiForLlm(rawText, piiContext);
  return provider.interpret({
    maskedCustomerText: maskedText,
    reasonCode: meta.reasonCode,
    language: meta.language,
  });
}
