import {
  type KnownPiiContext,
  redactPiiForLlm,
} from "@/modules/security/pii-redactor";

export type ReplyStage =
  | "greeting"
  | "ask_details"
  | "confirm"
  | "verified_success"
  | "invalid_input"
  | "no_promise"
  | "redirect"
  | "close_politely"
  | "clarify"
  | "pending_review";

export interface LlmInterpretationRequest {
  maskedCustomerText: string;
  reasonCode: string;
  language: string;
}

export interface LlmInterpretationResult {
  intentHint?: string;
  detectedLanguage?: "en" | "hi" | "hinglish" | "ta";
  suggestedClarification?: string;
  confidence?: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
}

export interface LlmTurnExtractionRequest {
  maskedCustomerText: string;
  reasonCode: string;
  language: string;
  currentStatus: string;
  savedDateIst?: string;
  savedSlot?: string;
  savedPincode?: string;
  hasLine1?: boolean;
  hasLandmark?: boolean;
  todayIst: string;
}

export interface LlmTurnExtractionResult {
  intentHint?: string;
  detectedLanguage?: "en" | "hi" | "hinglish" | "ta";
  dateIst?: string;
  slot?: "morning" | "afternoon" | "evening";
  line1?: string;
  landmark?: string;
  pincode?: string;
  confidence?: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
}

export interface LlmReplyHistoryTurn {
  role: "customer" | "agent";
  maskedText: string;
}

export interface LlmReplyDraftRequest {
  stage: ReplyStage;
  language: "en" | "hi" | "hinglish" | "ta";
  brandName: string;
  brandTone: string;
  reasonCode: string;
  recentTurns: LlmReplyHistoryTurn[];
  playbookSnippets?: string[];
  verifiedFacts: {
    dateIst?: string;
    slot?: string;
    pincode?: string;
    codAmount?: number;
    itemName?: string;
    tmsVerified: boolean;
    action?: string;
  };
  fallbackText: string;
}

export interface LlmReplyDraftResult {
  text?: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
}

/**
 * Abstraction for optional LLM natural-language interpretation and reply phrasing.
 * Deterministic authorization, consent, STOP/abuse, and policy rules
 * are ALWAYS enforced in code — never delegated to an LLM.
 */
export interface LlmProvider {
  interpret(request: LlmInterpretationRequest): Promise<LlmInterpretationResult>;
  extractTurn?(request: LlmTurnExtractionRequest): Promise<LlmTurnExtractionResult>;
  composeReply?(request: LlmReplyDraftRequest): Promise<LlmReplyDraftResult>;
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
 * Mandatory PII-safe wrapper around any LlmProvider interpretation call.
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

/**
 * Mandatory PII-safe wrapper around any LlmProvider structured extraction call.
 * Returns untrusted field proposals that MUST pass deterministic code validation.
 * Fails closed: if redaction throws PiiRedactionError, the LLM is NEVER called.
 */
export async function extractTurnSafely(
  provider: LlmProvider,
  rawText: string,
  piiContext: KnownPiiContext,
  meta: Omit<LlmTurnExtractionRequest, "maskedCustomerText">,
): Promise<LlmTurnExtractionResult> {
  if (!provider.extractTurn) {
    return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
  }
  const { maskedText } = redactPiiForLlm(rawText, piiContext);
  try {
    return await provider.extractTurn({
      maskedCustomerText: maskedText,
      ...meta,
    });
  } catch {
    return { tokensIn: 0, tokensOut: 0, estimatedCostInr: 0 };
  }
}

const POSITIVE_PROMISE_RE =
  /\b(we(?:'ll| will| can) (?:give|offer|provide|send|issue|apply) (?:you |your )?(?:a )?(?:refund|discount|coupon|cashback|compensation|free delivery)|discount (?:is )?(?:applied|approved)|refund (?:is )?(?:approved|initiated|processed)|free delivery (?:is )?(?:approved|included|applied)|waiv(?:e|ed) (?:the )?(?:fee|charge))/i;

const FALSE_SUCCESS_RE =
  /(has been (?:rescheduled|updated|switched|marked|cancelled|returned)|will (?:arrive|be delivered|be rescheduled|be updated)|is (?:now )?(?:scheduled|booked|confirmed|updated|rescheduled)|all set|confirmed!|reschedule ho gaya|update ho gaya|switch ho gaya|confirm ho gaya|bhej denge|kar diya hai|हो गया|செய்யப்பட்டது)/i;

const FAKE_CONFIRM_ON_ASK_RE =
  /(is this okay\??|reply\s+["']?yes|confirm karne ke liye|haan bol|ஆம் என அனுப்பவும்)/i;

const CONFIRMATION_CUE_RE =
  /(\?|confirm|haan|han\b|yes\b|हाँ|ஆம்|உறுதி)/i;

/**
 * Deterministic post-LLM safety guardrail for drafted WhatsApp replies.
 * Returns the trimmed reply if safe, otherwise `null` (caller uses template fallback).
 */
export function validateComposedReply(
  draft: string | undefined,
  request: LlmReplyDraftRequest,
): string | null {
  if (!draft) return null;
  // Normalize Unicode non-breaking hyphens/spaces so copy-pasted dates remain pure ASCII.
  const text = draft
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00A0\u202F]/g, " ")
    .trim();
  if (text.length < 8 || text.length > 360) return null;

  // Never allow hallucinated refunds/discounts/free delivery promises.
  if (POSITIVE_PROMISE_RE.test(text)) return null;

  // Never allow false success or fait-accompli claims when the TMS write is NOT verified.
  if (!request.verifiedFacts.tmsVerified && FALSE_SUCCESS_RE.test(text)) {
    return null;
  }

  // Confirmation stage MUST actually ask the customer to confirm.
  if (request.stage === "confirm" && !CONFIRMATION_CUE_RE.test(text)) {
    return null;
  }

  // Ask-details stage must NOT impersonate a confirmation prompt.
  if (request.stage === "ask_details" && FAKE_CONFIRM_ON_ASK_RE.test(text)) {
    return null;
  }

  // Must preserve critical verified identifiers when provided.
  if (
    (request.stage === "confirm" || request.stage === "verified_success") &&
    request.verifiedFacts.pincode &&
    !text.includes(request.verifiedFacts.pincode)
  ) {
    return null;
  }
  if (
    (request.stage === "confirm" || request.stage === "verified_success") &&
    request.verifiedFacts.dateIst &&
    !text.includes(request.verifiedFacts.dateIst)
  ) {
    return null;
  }

  return text;
}

/**
 * Composes a natural WhatsApp reply via the configured LLM provider using only
 * PII-masked recent turns, targeted playbook snippets, and code-verified facts.
 * Always falls back cleanly to `fallbackText` if no composer is configured,
 * on error, or on guardrail rejection.
 */
export async function composeReplySafely(
  provider: LlmProvider,
  request: LlmReplyDraftRequest,
): Promise<{
  text: string;
  usedLlm: boolean;
  tokensIn: number;
  tokensOut: number;
  estimatedCostInr: number;
}> {
  if (!provider.composeReply) {
    return {
      text: request.fallbackText,
      usedLlm: false,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostInr: 0,
    };
  }

  try {
    const res = await provider.composeReply(request);
    const safeText = validateComposedReply(res.text, request);
    if (!safeText) {
      return {
        text: request.fallbackText,
        usedLlm: false,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        estimatedCostInr: res.estimatedCostInr,
      };
    }
    return {
      text: safeText,
      usedLlm: true,
      tokensIn: res.tokensIn,
      tokensOut: res.tokensOut,
      estimatedCostInr: res.estimatedCostInr,
    };
  } catch {
    return {
      text: request.fallbackText,
      usedLlm: false,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostInr: 0,
    };
  }
}
