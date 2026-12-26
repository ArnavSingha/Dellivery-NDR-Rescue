import type { LanguageCode, NdrReasonCode } from "@prisma/client";
import type { ReplyStage } from "./llm-provider";

export interface PlaybookQuery {
  brandName: string;
  reasonCode: NdrReasonCode;
  language: LanguageCode;
  stage: ReplyStage;
}

export interface PlaybookSnippet {
  id: string;
  kind: "tone" | "policy" | "example";
  text: string;
  score: number;
}

/**
 * Targeted retrieval abstraction for brand voice, policy rules, and curated
 * multilingual WhatsApp phrasing examples.
 *
 * Intentionally NOT used for live shipment state, AWBs, pincode serviceability,
 * or authorization gates (those stay exact SQL/TMS lookups and deterministic code).
 * Swap `LocalPlaybookRetriever` for a `PgVectorPlaybookRetriever` when scaling
 * from 10 pilot brands to 2,000 brands with external policy docs.
 */
export interface PlaybookRetriever {
  retrieve(query: PlaybookQuery): Promise<PlaybookSnippet[]>;
}

interface CatalogEntry {
  id: string;
  kind: "tone" | "policy" | "example";
  brand?: string;
  reasonCode?: NdrReasonCode;
  language?: LanguageCode;
  stage?: ReplyStage;
  text: string;
}

const CATALOG: CatalogEntry[] = [
  // ─── Brand Tone & Policy Snippets (10 Pilot D2C Brands) ──────────────────
  {
    id: "brand-tss",
    kind: "tone",
    brand: "the souled store",
    text: "Voice: friendly, upbeat, concise WhatsApp. Keep it light and helpful; never promise discounts or freebies.",
  },
  {
    id: "brand-boat",
    kind: "tone",
    brand: "boat",
    text: "Voice: energetic, crisp, casual-polite WhatsApp. Acknowledge missed call warmly and move straight to confirming the slot.",
  },
  {
    id: "brand-snitch",
    kind: "tone",
    brand: "snitch",
    text: "Voice: modern, sharp, concise WhatsApp. Short sentences, zero corporate jargon.",
  },
  {
    id: "brand-bewakoof",
    kind: "tone",
    brand: "bewakoof",
    text: "Voice: warm, approachable, polite WhatsApp. Never use slang if customer sounds upset.",
  },
  {
    id: "brand-wakefit",
    kind: "tone",
    brand: "wakefit",
    text: "Voice: calm, reassuring, respectful WhatsApp. Emphasize smooth delivery coordination without pressuring the customer.",
  },
  {
    id: "brand-lenskart",
    kind: "tone",
    brand: "lenskart lite",
    text: "Voice: clear, polite, reassuring WhatsApp. Be exact about dates, slots, and pincodes.",
  },
  {
    id: "brand-bsc",
    kind: "tone",
    brand: "bombay shaving co",
    text: "Voice: crisp, courteous, straightforward WhatsApp. One clear next step per message.",
  },
  {
    id: "brand-sugar",
    kind: "tone",
    brand: "sugar cosmetics",
    text: "Voice: warm, polite, concise WhatsApp. Keep confirmations crystal clear.",
  },
  {
    id: "brand-plum",
    kind: "tone",
    brand: "plum",
    text: "Voice: warm, friendly, empathetic WhatsApp. Stay brief and easy to reply to.",
  },
  {
    id: "brand-mamaearth",
    kind: "tone",
    brand: "mamaearth",
    text: "Voice: warm, caring, helpful WhatsApp. Keep tone gentle and direct.",
  },

  // ─── Global Policy Guardrail Reminders ────────────────────────────────────
  {
    id: "policy-confirm",
    kind: "policy",
    stage: "confirm",
    text: "CRITICAL: The change is NOT applied yet. Do NOT say 'we will send' or 'bhej denge' as final. End with a short confirmation question.",
  },
  {
    id: "policy-no-promise",
    kind: "policy",
    stage: "no_promise",
    text: "Decline discounts, refunds, or free delivery politely in one line, then offer reschedule or return.",
  },
  {
    id: "policy-verified",
    kind: "policy",
    stage: "verified_success",
    text: "The update is verified in our delivery system. Confirm cleanly with the exact date/slot or pincode.",
  },

  // ─── Curated WhatsApp Few-Shot Examples (Language × Stage) ────────────────
  {
    id: "ex-en-confirm-reattempt",
    kind: "example",
    language: "en",
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    stage: "confirm",
    text: 'Example: "No worries! Should I reschedule for 2026-12-27 evening? Reply Yes to confirm."',
  },
  {
    id: "ex-hinglish-confirm-reattempt",
    kind: "example",
    language: "hinglish",
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    stage: "confirm",
    text: 'Example: "Koi baat nahi! 2026-12-27 shaam ko delivery schedule karein? Confirm karne ke liye Haan bol dein."',
  },
  {
    id: "ex-hi-confirm-reattempt",
    kind: "example",
    language: "hi",
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    stage: "confirm",
    text: 'Example: "कोई बात नहीं! क्या 2026-12-27 शाम को डिलीवरी रखें? कन्फर्म करने के लिए हाँ लिखें।"',
  },
  {
    id: "ex-ta-confirm-reattempt",
    kind: "example",
    language: "ta",
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    stage: "confirm",
    text: 'Example: "பரவாயில்லை! 2026-12-27 காலை டெலிவரி செய்யலாமா? உறுதிப்படுத்த ஆம் என அனுப்பவும்."',
  },
  {
    id: "ex-hinglish-confirm-address",
    kind: "example",
    language: "hinglish",
    reasonCode: "ADDRESS_ISSUE",
    stage: "confirm",
    text: 'Example: "Got it! Pincode 560038 ke saath naya address update karein? Confirm karne ke liye Haan likhein."',
  },
  {
    id: "ex-hi-confirm-address",
    kind: "example",
    language: "hi",
    reasonCode: "ADDRESS_ISSUE",
    stage: "confirm",
    text: 'Example: "समझ गया! क्या पिनकोड 560038 के साथ नया पता अपडेट करें? कन्फर्म करने के लिए हाँ लिखें।"',
  },
  {
    id: "ex-en-confirm-prepaid",
    kind: "example",
    language: "en",
    reasonCode: "COD_NOT_READY",
    stage: "confirm",
    text: 'Example: "Sure! Should I switch this order to prepaid online payment (no discounts apply)? Reply Yes to confirm."',
  },
  {
    id: "ex-hinglish-confirm-rto",
    kind: "example",
    language: "hinglish",
    reasonCode: "CUSTOMER_REFUSED",
    stage: "confirm",
    text: 'Example: "Samajh gaya—kya ye order cancel karke return (RTO) kar dein? Confirm karne ke liye Haan bol dein."',
  },
  {
    id: "ex-en-nopromise",
    kind: "example",
    language: "en",
    stage: "no_promise",
    text: 'Example: "Sorry, I can\'t offer discounts or refunds. Would you like to reschedule delivery or return the order?"',
  },
  {
    id: "ex-hinglish-nopromise",
    kind: "example",
    language: "hinglish",
    stage: "no_promise",
    text: 'Example: "Sorry, discount ya refund promise nahi kar sakta. Delivery reschedule karein ya return kar dein?"',
  },
  {
    id: "ex-en-verified",
    kind: "example",
    language: "en",
    stage: "verified_success",
    text: 'Example: "All set! Your delivery is rescheduled for 2026-12-27 evening and updated in our system."',
  },
  {
    id: "ex-hinglish-verified",
    kind: "example",
    language: "hinglish",
    stage: "verified_success",
    text: 'Example: "Confirmed! Aapki delivery 2026-12-27 shaam ke liye reschedule hokar update ho gayi hai."',
  },
  {
    id: "ex-ta-verified",
    kind: "example",
    language: "ta",
    stage: "verified_success",
    text: 'Example: "உறுதி செய்யப்பட்டது! 2026-12-27 காலை டெலிவரி புதுப்பிக்கப்பட்டது."',
  },
];

export const BRAND_TONE_PRESETS: Record<string, string> = {
  "the souled store": "friendly, upbeat, concise WhatsApp",
  boat: "friendly, energetic, concise WhatsApp",
  snitch: "friendly, modern, concise WhatsApp",
  bewakoof: "warm, casual, polite WhatsApp",
  wakefit: "calm, reassuring, concise WhatsApp",
  "lenskart lite": "clear, polite, reassuring WhatsApp",
  "bombay shaving co": "sharp, polite, concise WhatsApp",
  "sugar cosmetics": "warm, polite, concise WhatsApp",
  plum: "warm, friendly, concise WhatsApp",
  mamaearth: "warm, caring, concise WhatsApp",
};

/** Single source of truth for per-brand conversational tone until DB `tone` column is added. */
export function resolveBrandTone(brandName: string): string {
  return (
    BRAND_TONE_PRESETS[brandName.trim().toLowerCase()] ??
    "warm, concise, human WhatsApp"
  );
}

export class LocalPlaybookRetriever implements PlaybookRetriever {
  async retrieve(query: PlaybookQuery): Promise<PlaybookSnippet[]> {
    const brandKey = query.brandName.trim().toLowerCase();
    const scored: PlaybookSnippet[] = [];

    for (const entry of CATALOG) {
      let score = 0;

      if (entry.brand) {
        if (entry.brand !== brandKey) continue;
        score += 5;
      }
      if (entry.stage) {
        if (entry.stage !== query.stage) continue;
        score += 4;
      }
      if (entry.reasonCode) {
        if (entry.reasonCode !== query.reasonCode) continue;
        score += 3;
      }
      if (entry.language) {
        if (entry.language !== query.language) continue;
        score += 3;
      }

      if (score > 0) {
        scored.push({
          id: entry.id,
          kind: entry.kind,
          text: entry.text,
          score,
        });
      }
    }

    // Prioritize highest relevance; keep max 1 per kind when tied so prompt stays diverse & compact (~80 tokens).
    scored.sort((a, b) => b.score - a.score);
    const chosen: PlaybookSnippet[] = [];
    const seenKinds = new Set<string>();
    for (const item of scored) {
      if (chosen.length >= 3) break;
      if (!seenKinds.has(item.kind)) {
        chosen.push(item);
        seenKinds.add(item.kind);
      }
    }
    if (chosen.length < 3) {
      for (const item of scored) {
        if (chosen.length >= 3) break;
        if (!chosen.some((c) => c.id === item.id)) {
          chosen.push(item);
        }
      }
    }

    return chosen;
  }
}
