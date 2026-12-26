import {
  addIstDays,
  getIstDateParts,
  getIstDayOfWeek,
} from "@/lib/time";
import type { DeliverySlot } from "@/modules/tms/types";

export const INDIAN_PINCODE_RE = /^[1-9]\d{5}$/;

export interface PincodeExtraction {
  rawCandidate: string | null;
  isValidSixDigit: boolean;
  reason?: "MISSING" | "INVALID_LENGTH" | "INVALID_FORMAT";
}

export function validateIndianPincode(pincode: string): {
  valid: boolean;
  normalized: string;
  reason?: "INVALID_LENGTH" | "INVALID_FORMAT";
} {
  const normalized = pincode.trim();
  if (!/^\d+$/.test(normalized)) {
    return { valid: false, normalized, reason: "INVALID_FORMAT" };
  }
  if (normalized.length !== 6) {
    return { valid: false, normalized, reason: "INVALID_LENGTH" };
  }
  if (!INDIAN_PINCODE_RE.test(normalized)) {
    return { valid: false, normalized, reason: "INVALID_FORMAT" };
  }
  return { valid: true, normalized };
}

/**
 * Extracts a pincode candidate from natural-language text (supporting explicit
 * "pincode 560038" / "पिनकोड 11001" / "பின்கோடு 64101" / standalone 5- or 6-digit tokens).
 */
export function extractPincodeCandidate(text: string): PincodeExtraction {
  const labeledMatch = text.match(
    /(?:pin\s*code|pincode|pin|पिनकोड|पिन\s*कोड|பின்கோடு|பின்\s*கோடு)\s*[:\-]?\s*(\d{4,7})\b/i,
  );
  if (labeledMatch && labeledMatch[1]) {
    const val = validateIndianPincode(labeledMatch[1]);
    return val.valid
      ? { rawCandidate: val.normalized, isValidSixDigit: true }
      : { rawCandidate: labeledMatch[1], isValidSixDigit: false, reason: val.reason };
  }

  // Standalone 6-digit candidate (valid Indian pincode check)
  const sixMatch = text.match(/\b([1-9]\d{5})\b/);
  if (sixMatch && sixMatch[1]) {
    return { rawCandidate: sixMatch[1], isValidSixDigit: true };
  }

  // Explicit 5-digit invalid pincode candidate (e.g. must_reject_pincode cases)
  const fiveMatch = text.match(/\b(\d{5})\b/);
  if (fiveMatch && fiveMatch[1]) {
    return {
      rawCandidate: fiveMatch[1],
      isValidSixDigit: false,
      reason: "INVALID_LENGTH",
    };
  }

  return { rawCandidate: null, isValidSixDigit: false, reason: "MISSING" };
}

export interface ParsedAddressFields {
  line1: string | null;
  landmark: string | null;
  pincode: string | null;
  invalidPincodeCandidate: string | null;
}

/**
 * Deterministic local address extractor so raw street addresses are parsed
 * BEFORE any optional LLM call (PII never leaves the server).
 */
export function extractAddressFields(text: string): ParsedAddressFields {
  const pinInfo = extractPincodeCandidate(text);
  const pincode = pinInfo.isValidSixDigit ? pinInfo.rawCandidate : null;
  const invalidPincodeCandidate =
    !pinInfo.isValidSixDigit && pinInfo.rawCandidate
      ? pinInfo.rawCandidate
      : null;

  // Extract landmark using English / Hindi / Hinglish / Tamil markers
  // (Supports both prepositional "near X" and Indian postpositional "X के पास / X ke paas / X அருகில்")
  let landmark: string | null = null;
  const landmarkPatterns = [
    /(?:near|landmark|opp\.?|opposite|behind|beside|next to)\s+([^,.;\n]+)/i,
    /,\s*([^,.;\n]+?)\s+(?:के\s*पास|नज़दीक|नजदीक)(?=[,.;\s]|$)/,
    /,\s*([^,.;\n]+?)\s+(?:ke\s+paas|ke\s+pass|paas|pass)(?=[,.;\s]|$)/i,
    /,\s*([^,.;\n]+?)\s+அருகில்(?=[,.;\s]|$)/,
    /(?:के\s*पास|लैंडमार्क|नज़दीक|नजदीक)\s+([^,.;\n]+)/i,
    /(?:paas|pass|ke\s+paas|saamne|samne)\s+([^,.;\n]+)/i,
    /(?:அருகில்|அடையாளம்)\s+([^,.;\n]+)/i,
  ];
  for (const re of landmarkPatterns) {
    const m = text.match(re);
    if (m && m[1]) {
      // Strip trailing pincode phrase if captured in the landmark clause
      const cleaned = m[1]
        .replace(
          /(?:,?\s*(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*\d+.*)$/i,
          "",
        )
        .trim();
      if (cleaned.length >= 2) {
        landmark = cleaned;
        break;
      }
    }
  }

  // Extract line1 by removing prefix statements, landmark clause, and pincode clause
  let line1Candidate = text
    .replace(
      /^(?:the\s+address\s+is\s+wrong\.?\s*it\s+is|wrong\s+address\.?\s*it\s+is|new\s+address\s*[:\-]?|address\s+(?:galat\s+hai|is\s+wrong)[.।]?\s*|ghar\s+ka\s+number\s+missing\s+tha[.।]?\s*|address\s*[:\-]?|my\s+address\s+is|mera\s+(?:address|pata)\s*(?:galat\s+hai[.।]?\s*)?(?:hai)?|पता\s+गलत\s+है[।.]?\s*|मेरा\s+पता\s*(?:गलत\s+है[।.]?\s*)?|முகவரி\s+தவறு[.।]?\s*|பழைய\s+முகவரி\s+தவறு[.।]?\s*|புதிய\s+முகவரி\s*[:\-]?)/i,
      "",
    )
    .replace(
      /,\s*[^,.;\n]+?\s+(?:के\s*पास|नज़दीक|नजदीक|ke\s+paas|ke\s+pass|அருகில்)(?=[,.;\s]|$)/gi,
      "",
    )
    .replace(
      /,?\s*(?:near|landmark|opp\.?|opposite|behind|beside|next to|के\s*पास|लैंडमार्क|नज़दीक|नजदीक|paas|pass|ke\s+paas|அருகில்|அடையாளம்)\s+[^,.;\n]+/i,
      "",
    )
    .replace(
      /,?\s*(?:pin\s*code|pincode|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*\d+/gi,
      "",
    )
    .replace(/\b\d{5,6}\b/g, "")
    .replace(/^[,\s.:;\-]+|[,\s.:;\-]+$/g, "")
    .trim();

  if (line1Candidate.length < 4) {
    // Fallback: if no explicit prefix removed, keep structured address fragment only
    line1Candidate = "";
  }

  return {
    line1: line1Candidate || null,
    landmark,
    pincode,
    invalidPincodeCandidate,
  };
}

export function extractDeliverySlot(text: string): DeliverySlot | null {
  const lower = text.toLowerCase();
  if (
    /\b(morning|subah|mrng)\b/.test(lower) ||
    /\b\d{1,2}(?::\d{2})?\s*am\b/.test(lower) ||
    /सुबह|प्रातः|காலை/.test(text)
  ) {
    return "morning";
  }
  if (
    /\b(afternoon|dopahar|dopehar|noon)\b/.test(lower) ||
    /\b\d{1,2}(?::\d{2})?\s*pm\b/.test(lower) ||
    /दोपहर|மதியம்/.test(text)
  ) {
    return "afternoon";
  }
  if (
    /\b(evening|shaam|sham|night)\b/.test(lower) ||
    /शाम|சாயங்காலம்|மாலை/.test(text)
  ) {
    return "evening";
  }
  return null;
}

/**
 * Extracts target delivery date in IST (YYYY-MM-DD) relative to CURRENT clock `now`.
 * NEVER uses old NDR attemptedAt timestamps.
 */
export function extractTargetDateIst(
  text: string,
  now: Date = new Date(),
): string | null {
  const today = getIstDateParts(now).dateStr;
  // Normalize Unicode hyphens/dashes (e.g. U+2011 non-breaking hyphen copy-pasted from LLM output).
  const normalizedText = text.replace(/[\u2010-\u2015\u2212]/g, "-");
  const lower = normalizedText.toLowerCase();

  // Explicit ISO date
  const iso = normalizedText.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso && iso[1]) return iso[1];

  // Explicit "in N days" / "after N days" / "N din baad" / "N दिन बाद"
  const inDays = lower.match(/\b(?:in|after)\s+(\d+)\s+days?\b/);
  if (inDays && inDays[1]) {
    return addIstDays(today, Number(inDays[1]));
  }
  const dinBaad = lower.match(/\b(\d+)\s+din\s+baad\b/);
  if (dinBaad && dinBaad[1]) {
    return addIstDays(today, Number(dinBaad[1]));
  }

  // Day after tomorrow (check before tomorrow so "நாளை மறுநாள்" matches properly)
  if (
    /\b(day after tomorrow|parso|parson|overmorrow)\b/.test(lower) ||
    /परसों|நாளை மறுநாள்|மறுநாள்/.test(text)
  ) {
    return addIstDays(today, 2);
  }

  // Tomorrow
  if (/\b(tomorrow|tmrw|tmr|kal)\b/.test(lower) || /कल|நாளை/.test(text)) {
    return addIstDays(today, 1);
  }

  // Today
  if (/\b(today|aaj)\b/.test(lower) || /आज|இன்று/.test(text)) {
    return today;
  }

  // Explicit Sunday mention (so validator rejects it loudly!)
  if (/\b(sunday|ravivar|itwaar|itwar)\b/.test(lower) || /रविवार|ஞாயிறு/.test(text)) {
    const dow = getIstDayOfWeek(today);
    const offset = dow === 0 ? 0 : 7 - dow;
    return addIstDays(today, offset);
  }

  // Next weekday name (mon-sat)
  const weekdays: Array<[RegExp, number]> = [
    [/\b(monday|somwar)\b|सोमवार|திங்கள்/i, 1],
    [/\b(tuesday|mangalwar)\b|मंगलवार|செவ்வாய்/i, 2],
    [/\b(wednesday|budhwar)\b|बुधवार|புதன்/i, 3],
    [/\b(thursday|guruwar)\b|गुरुवार|வியாழன்/i, 4],
    [/\b(friday|shukrawar)\b|शुक्रवार|வெள்ளி/i, 5],
    [/\b(saturday|shaniwar)\b|शनिवार|சனி/i, 6],
  ];
  for (const [re, targetDow] of weekdays) {
    if (re.test(text)) {
      const todayDow = getIstDayOfWeek(today);
      const diff = (targetDow - todayDow + 7) % 7;
      return addIstDays(today, diff);
    }
  }

  return null;
}
