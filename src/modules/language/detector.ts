import type { LanguageCode } from "@prisma/client";

export interface LanguageDetectionResult {
  language: LanguageCode;
  confidence: number;
  switched: boolean;
}

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;
const DEVANAGARI_SCRIPT_RE = /[\u0900-\u097F]/;

// High-precision Roman-script Hindi/Hinglish lexical tokens
const HINGLISH_MARKERS = new Set([
  "haan",
  "han",
  "nahi",
  "nhi",
  "kal",
  "parso",
  "aaj",
  "bhejo",
  "bhej",
  "bhejna",
  "karo",
  "karna",
  "kardo",
  "chahiye",
  "mera",
  "meri",
  "mere",
  "pata",
  "galat",
  "sahi",
  "hai",
  "hain",
  "tha",
  "thi",
  "subah",
  "dopahar",
  "dopehar",
  "shaam",
  "sham",
  "raat",
  "baje",
  "do",
  "toh",
  "to",
  "lunga",
  "lungi",
  "dunga",
  "dungi",
  "wapas",
  "lejao",
  "rakh",
  "band",
  "mat",
  "kya",
  "kyun",
  "kyu",
  "pagal",
  "bekaar",
  "bekar",
  "dimaag",
  "khao",
  "baar",
  "kaun",
  "jeeta",
  "accha",
  "achha",
  "batao",
  "ek",
  "pehle",
  "phir",
  "ghar",
  "paas",
  "pass",
  "mein",
  "me",
  "par",
  "pe",
  "wala",
  "wali",
  "hi",
  "kiya",
  "maine",
  "ab",
  "theek",
  "thik",
  "ji",
  "bhaiya",
  "kripya",
]);

/**
 * Resolves the initial greeting language solely from `preferred_language`.
 * NEVER infers language from city or pincode.
 * Defaults to "en" when preferred_language is null or unrecognized.
 */
export function resolveInitialLanguage(
  preferredLanguage: string | null | undefined,
): LanguageCode {
  if (!preferredLanguage) return "en";
  const norm = preferredLanguage.trim().toLowerCase();
  if (norm === "hi" || norm === "hindi") return "hi";
  if (norm === "ta" || norm === "tamil") return "ta";
  if (norm === "hinglish") return "hinglish";
  if (norm === "en" || norm === "english") return "en";
  return "en";
}

/**
 * Detects language directly from customer reply text.
 * Preserves current language for neutral single-word commands like "STOP".
 */
export function detectLanguageFromText(
  text: string,
  previousLanguage: LanguageCode = "en",
): LanguageDetectionResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { language: previousLanguage, confidence: 0, switched: false };
  }

  // Neutral universal opt-out word keeps previous language
  if (/^stop[.!?\s]*$/i.test(trimmed)) {
    return { language: previousLanguage, confidence: 0.5, switched: false };
  }

  if (TAMIL_SCRIPT_RE.test(trimmed)) {
    return {
      language: "ta",
      confidence: 0.99,
      switched: previousLanguage !== "ta",
    };
  }

  if (DEVANAGARI_SCRIPT_RE.test(trimmed)) {
    return {
      language: "hi",
      confidence: 0.99,
      switched: previousLanguage !== "hi",
    };
  }

  const tokens = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return { language: previousLanguage, confidence: 0.2, switched: false };
  }

  let hinglishHits = 0;
  for (const tok of tokens) {
    if (HINGLISH_MARKERS.has(tok)) {
      hinglishHits += 1;
    }
  }

  const ratio = hinglishHits / tokens.length;
  if (hinglishHits >= 2 || (tokens.length <= 3 && hinglishHits >= 1 && ratio >= 0.34)) {
    // Avoid misclassifying pure English words ("hi", "to", "me", "do", "pass", "par") alone
    const WEAK_ENGLISH_OVERLAP = new Set(["hi", "to", "me", "do", "pass", "par"]);
    const strongHits = tokens.filter(
      (t) => HINGLISH_MARKERS.has(t) && !WEAK_ENGLISH_OVERLAP.has(t),
    ).length;
    if (strongHits >= 1) {
      return {
        language: "hinglish",
        confidence: Math.min(0.95, 0.65 + strongHits * 0.12),
        switched: previousLanguage !== "hinglish",
      };
    }
  }

  return {
    language: "en",
    confidence: 0.85,
    switched: previousLanguage !== "en",
  };
}
