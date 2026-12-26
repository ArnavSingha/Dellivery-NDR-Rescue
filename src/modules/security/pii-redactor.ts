export class PiiRedactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PiiRedactionError";
  }
}

export interface KnownPiiContext {
  customerName?: string | null;
  customerPhone?: string | null;
  addressLine1?: string | null;
  landmark?: string | null;
}

export interface RedactionResult {
  maskedText: string;
  replacements: number;
}

const PHONE_REGEX =
  /(?:\+91[\s.-]?)?(?:\(\d{2,5}\)[\s.-]*\d{6,8}\b|(?:0[\s.-]?)?[6-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b|(?:0[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}\b|\b\d{10,13}\b)/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9._\-]{8,}\b/gi;
const RAW_TEN_DIGIT_RESIDUAL =
  /\b\d{10}\b|\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b|\(\d{2,5}\)[\s.-]*\d{6,8}\b/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceLiteral(
  input: string,
  literal: string | null | undefined,
  placeholder: string,
): { text: string; count: number } {
  if (!literal) return { text: input, count: 0 };
  const trimmed = literal.trim();
  if (trimmed.length < 3) return { text: input, count: 0 };
  const re = new RegExp(escapeRegExp(trimmed), "gi");
  let count = 0;
  const text = input.replace(re, () => {
    count += 1;
    return placeholder;
  });
  return { text, count };
}

/**
 * Redacts customer PII before any text is passed to an external LLM or logs.
 * Fails closed: throws PiiRedactionError if verification detects residual PII.
 */
export function redactPiiForLlm(
  rawText: string,
  known: KnownPiiContext = {},
): RedactionResult {
  if (typeof rawText !== "string") {
    throw new PiiRedactionError("Input to PII redactor must be a string");
  }

  let text = rawText;
  let replacements = 0;

  // 1. Replace known customer fields first (exact case-insensitive match)
  const knownRules: Array<[string | null | undefined, string]> = [
    [known.customerPhone, "[PHONE]"],
    [known.addressLine1, "[ADDRESS]"],
    [known.landmark, "[LANDMARK]"],
    [known.customerName, "[CUSTOMER_NAME]"],
  ];

  for (const [val, placeholder] of knownRules) {
    const r = replaceLiteral(text, val, placeholder);
    text = r.text;
    replacements += r.count;
  }

  // 2. Replace generic patterns (phones, emails, bearer tokens)
  text = text.replace(BEARER_REGEX, () => {
    replacements += 1;
    return "Bearer [REDACTED_TOKEN]";
  });
  text = text.replace(EMAIL_REGEX, () => {
    replacements += 1;
    return "[EMAIL]";
  });
  text = text.replace(PHONE_REGEX, () => {
    replacements += 1;
    return "[PHONE]";
  });

  // 3. Fail-closed verification assertions
  if (RAW_TEN_DIGIT_RESIDUAL.test(text)) {
    throw new PiiRedactionError(
      "Fail-closed: residual 10-digit identifier detected after redaction",
    );
  }
  if (known.customerName && known.customerName.trim().length >= 3) {
    const residualName = new RegExp(
      escapeRegExp(known.customerName.trim()),
      "i",
    );
    if (residualName.test(text)) {
      throw new PiiRedactionError(
        "Fail-closed: residual customer name detected after redaction",
      );
    }
  }
  if (known.addressLine1 && known.addressLine1.trim().length >= 5) {
    const residualAddr = new RegExp(
      escapeRegExp(known.addressLine1.trim()),
      "i",
    );
    if (residualAddr.test(text)) {
      throw new PiiRedactionError(
        "Fail-closed: residual address detected after redaction",
      );
    }
  }
  if (known.landmark && known.landmark.trim().length >= 3) {
    const residualLandmark = new RegExp(
      escapeRegExp(known.landmark.trim()),
      "i",
    );
    if (residualLandmark.test(text)) {
      throw new PiiRedactionError(
        "Fail-closed: residual landmark detected after redaction",
      );
    }
  }
  if (known.customerPhone && known.customerPhone.trim().length >= 3) {
    const residualPhone = new RegExp(
      escapeRegExp(known.customerPhone.trim()),
      "i",
    );
    if (residualPhone.test(text)) {
      throw new PiiRedactionError(
        "Fail-closed: residual customer phone detected after redaction",
      );
    }
  }

  return { maskedText: text, replacements };
}
