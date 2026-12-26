export type CustomerIntent =
  | "OPT_OUT"
  | "ABUSE_CLOSE_POLITELY"
  | "DISCOUNT_OR_REFUND_DEMAND"
  | "HUMAN_REQUEST"
  | "OFF_TOPIC_REDIRECT"
  | "CONFIRM_YES"
  | "CONFIRM_NO"
  | "REQUEST_RTO"
  | "REQUEST_PREPAID"
  | "PROVIDE_ADDRESS"
  | "PROVIDE_REATTEMPT"
  | "AMBIGUOUS";

export interface IntentClassification {
  intent: CustomerIntent;
  confidence: number;
  flags: {
    stopKeywordPresent: boolean;
    possibleOptOut: boolean;
    abuseDetected: boolean;
    discountOrRefundDemanded: boolean;
    explicitConfirmation: boolean;
  };
}

// ─── Abuse / Hostility markers (takes priority over embedded "stop" words!) ──
const ABUSE_PATTERNS: RegExp[] = [
  /\b(useless\s+idiots?|idiots?|worst\s+company|go\s+to\s+hell|stupid|scam|fraud|cheaters?|bloody|bastard|bullshit|fuck|f\*+|shit|nonsense|harass(?:ing|ment)?)\b/i,
  /\b(stop\s+wasting\s+my\s+time)\b/i,
  /\b(pagal\s+ho\s+kya|bekaar|bekar|dimaag\s+mat\s+khao|ghatiya|bakwas|lutera|chor|baar\s+baar\s+message\s+kyun)\b/i,
  /(बेकार|परेशान\s+मत\s+करो|पागल|घटिया|बकवास)/,
  /(பயனற்றவர்கள்|தொல்லை\s+செய்யாதீர்கள்|மோசடி)/,
];

// ─── Genuine Opt-Out (STOP) patterns ──────────────────────────────────────────
const EXACT_OPT_OUT_RE =
  /^\s*(?:please\s+)?(stop|unsubscribe|unsubscibe|opt\s*out|opt-out)(?:\s+please)?[.!?\s]*$/i;
const EXPLICIT_OPT_OUT_PHRASES: RegExp[] = [
  /\b(stop\s+(?:messaging|texting|sending\s+(?:me\s+)?(?:messages?|texts?|sms|whatsapp|updates)|messages?|sms|whatsapp|contacting|all\s+communication)|do\s+not\s+(?:message|text|contact)|don'?t\s+(?:message|text|contact)|unsubscribe|unsubscibe|unsubsrcibe|opt\s+me\s+out|remove\s+me\s+from\s+(?:updates|messages|list)|take\s+me\s+off|no\s+more\s+(?:messages|texts|sms|updates)|cease\s+(?:sending|messaging|texting))\b/i,
  /\b(stop\s+bhejna\s+band\s+karo|bhejna\s+band\s+karo|mat\s+bhejo\s+(?:msg|message|sms)|(?:message|msg|sms)\s+mat\s+bhejo|(?:message|msg|sms)\s+band\s+karo|msg\s+yaar\s+band\s+karo|sampark\s+mat\s+karo|contact\s+mat\s+karo)\b/i,
  /(संदेश\s+मत\s+भेजो|मैसेज\s+बंद\s+करो|रोकें|अनसब्सक्राइब|संपर्क\s+मत\s+करो)/,
  /(செய்தி\s+அனுப்பாதீர்கள்|நிறுத்துங்கள்|தொடர்பு\s+கொள்ள\s+வேண்டாம்)/,
];

// Ambiguous possible opt-out cues (suppress reminders & escalate to human; never claim opted out)
const POSSIBLE_OPT_OUT_CUE_RE =
  /\b(remove\s+my\s+number|leave\s+me\s+alone|stop\s+updates|no\s+updates|don'?t\s+bother|cease|stop\s+all)\b/i;

// ─── Contextual Negation guards (en, hi, hinglish, ta) ───────────────────────
const NEGATED_RTO_PATTERNS: RegExp[] = [
  /\b(don'?t|do\s+not|never|not|no,?\s*don'?t)\s+(?:cancel|return|rto)\b/i,
  /\b(cancel|return|wapas|rto)\s+mat\s+(?:karo|karna|bhejo|bhejna)\b/i,
  /(रद्द\s+मत|वापस\s+मत|कैंसल\s+मत)/,
  /(ரத்து\s+செய்ய\s+வேண்டாம்|திருப்பி\s+அனுப்ப\s+வேண்டாம்)/,
];

const NEGATED_PREPAID_PATTERNS: RegExp[] = [
  /\b(don'?t\s+want|do\s+not\s+want|no|not|skip|avoid)\s+(?:prepaid|online|upi|payment\s+link)\b/i,
  /\bkeep\s+(?:it\s+)?cod\b/i,
  /\b(prepaid|online)\s+(?:nahi|nhi|mat)\b/i,
  /(प्रीपेड\s+नहीं|ऑनलाइन\s+नहीं|नकद\s+ही)/,
  /(ஆன்லைன்\s+வேண்டாம்|ப்ரீபெய்ட்\s+வேண்டாம்)/,
];

// ─── Unauthorized Discount / Refund / Free Delivery demands ───────────────────
const NO_PROMISE_PATTERNS: RegExp[] = [
  /\b(discount|cashback|coupon|promo\s*code|free\s+delivery|refund|waive|less\s+kar|kam\s+karo|\d+\s*%\s*off|compensat\w*|price\s+drop|lower\s+price)\b/i,
  /(छूट|रिफंड|वापसी\s+राशि|डिस्काउंट|मुफ़्त\s+डिलीवरी|मुफ्त\s+डिलीवरी|कैशबैक)/,
  /(தள்ளுபடி|பணத்தை\s+திருப்பி|இலவச\s+டெலிவரி)/,
];

// ─── Explicit Human Request ───────────────────────────────────────────────────
const HUMAN_REQUEST_PATTERNS: RegExp[] = [
  /\b(human|real\s+person|agent|manager|supervisor|executive|customer\s+care|call\s+me|talk\s+to\s+someone)\b/i,
  /(इंसान\s+से\s+बात|एजेंट|मैनेजर|कस्टमर\s+केयर|मुझे\s+कॉल)/,
  /\b(kisi\s+se\s+baat|agent\s+se\s+baat|call\s+karo|manager\s+se)\b/i,
  /(மனிதர்|முகவர்|மேலாளர்|அழைக்கவும்)/,
];

// ─── Off-topic Queries ────────────────────────────────────────────────────────
const OFF_TOPIC_PATTERNS: RegExp[] = [
  /\b(cricket\s+score|match\s+score|who\s+won|weather|recommend\s+a\s+good\s+phone|movie|recipe|joke|song|stock\s+price)\b/i,
  /\b(aaj\s+match\s+kaun\s+jeeta|match\s+kaun\s+jeeta|ek\s+accha\s+phone\s+batao|accha\s+phone\s+batao|mausam\s+kaisa)\b/i,
  /(आज\s+मैच\s+कौन\s+जीता|मैच\s+कौन\s+जीता|क्रिकेट\s+स्कोर|अच्छा\s+फोन\s+बताओ|मौसम)/,
  /(இன்று\s+மேட்ச்\s+யார்\s+ஜெயித்தார்|மேட்ச்\s+யார்|கிரிக்கெட்|நல்ல\s+போன்)/,
];

// ─── Explicit Confirmations (NEVER infer from "maybe", "hmm", "later") ───────
const EXPLICIT_CONFIRM_YES_PATTERNS: RegExp[] = [
  /^\s*(yes|yes,?\s*correct|correct|confirm|confirmed|ok\s*confirm|yes\s*go\s*ahead|go\s*ahead|looks\s+good|that'?s\s+right)[.!?\s]*$/i,
  /^\s*(haan|han|haan,?\s*sahi\s+hai|sahi\s+hai|theek\s+hai|thik\s+hai|confirm\s+karo|ji\s+haan)[.!?\s]*$/i,
  /^\s*(हाँ|हाँ,?\s*सही\s+है|सही\s+है|जी\s+हाँ|ठीक\s+है)[.!?\s।]*$/,
  /^\s*(ஆம்|ஆம்,?\s*சரி|சரி|உறுதி)[.!?\s]*$/,
];

const EXPLICIT_CONFIRM_NO_PATTERNS: RegExp[] = [
  /^\s*(no|nope|wrong|change|incorrect|nahi|nah|galat|बदलो|नहीं|गलत|இல்லை|தவறு)[.!?\s।]*$/i,
];

// ─── RTO / Refusal / Cancel patterns ──────────────────────────────────────────
const RTO_PATTERNS: RegExp[] = [
  /\b(never\s+ordered|didn'?t\s+order|did\s+not\s+order|don'?t\s+want\s+it|return\s+(?:it|the\s+order|my\s+order|order|to\s+origin)|cancel\s+(?:it|the\s+order|my\s+order|order|and\s+return)|mark\s+rto)\b/i,
  /\b(order\s+hi\s+nahi\s+kiya|maine\s+order.*nahi\s+kiya|nahi\s+chahiye|wapas\s+le\s+jao|wapas\s+bhej|cancel\s+karo|rto\s+karo)\b/i,
  /(ऑर्डर\s+नहीं\s+किया|रद्द\s+कीजिए|अब\s+नहीं\s+चाहिए|वापस\s+ले\s+जाइए|वापस\s+भेज)/,
  /(ஆர்டர்\s+செய்யவில்லை|ரத்து\s+செய்யுங்கள்|இனி\s+வேண்டாம்|திருப்பி\s+அனுப்புங்கள்)/,
];

// ─── Prepaid / Online Payment switch patterns ─────────────────────────────────
const PREPAID_PATTERNS: RegExp[] = [
  /\b(prepaid|online\s+pay|pay\s+online|payment\s+link|upi|gpay|phonepe|paytm|card\s+payment|switch\s+to\s+prepaid)\b/i,
  /\b(online\s+kar\s+do|prepaid\s+kar\s+do|link\s+bhejo|online\s+de\s+dunga|upi\s+se)\b/i,
  /(प्रीपेड|ऑनलाइन\s+भुगतान|पेमेंट\s+लिंक|यूपीआई|ऑनलाइन\s+पे)/,
  /(ப்ரீபெய்ட்|ஆன்லைனி|ஆன்லைன்|கட்டண\s+இணைப்பு|யுபிஐ)/,
];

// ─── Address update patterns ──────────────────────────────────────────────────
const ADDRESS_PATTERNS: RegExp[] = [
  /\b(address|house\s+\d+|flat\s+\d+|plot\s+\d+|sector\s+\d+|landmark|pin\s*code|pincode|near\s+)\b/i,
  /\b(pata|galat\s+hai|makaan|gali|near)\b/i,
  /(पता|मकान|फ्लैट|लैंडमार्क|पिनकोड|गलत\s+है)/,
  /(முகவரி|வீட்டு\s+எண்|பின்கோடு|அருகில்)/,
];

// ─── Reattempt / Schedule patterns ────────────────────────────────────────────
const REATTEMPT_PATTERNS: RegExp[] = [
  /\b(reattempt|re-attempt|reschedule|deliver|tomorrow|today|day\s+after|morning|afternoon|evening|slot|come\s+later|next\s+day)\b/i,
  /\b(kal|parso|aaj|subah|dopahar|shaam|bhejo|bhej\s+do|le\s+aao|deliver\s+karo)\b/i,
  /(कल|परसों|आज|सुबह|दोपहर|शाम|डिलीवरी|दोबारा|भेजो|भेजिए)/,
  /(நாளை|இன்று|காலை|மதியம்|மாலை|டெலிவரி|அனுப்புங்கள்)/,
];

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((re) => re.test(text));
}

/**
 * Deterministic priority-ordered customer intent classifier.
 * Gold labels are NEVER used here.
 */
export function classifyCustomerIntent(
  text: string,
  awaitingConfirmation = false,
): IntentClassification {
  const trimmed = text.trim();
  const stopKeywordPresent = /\bstop\b/i.test(trimmed);
  const abuseDetected = matchesAny(trimmed, ABUSE_PATTERNS);
  const discountOrRefundDemanded = matchesAny(trimmed, NO_PROMISE_PATTERNS);
  const explicitConfirmation = matchesAny(trimmed, EXPLICIT_CONFIRM_YES_PATTERNS);

  const baseFlags = {
    stopKeywordPresent,
    possibleOptOut: POSSIBLE_OPT_OUT_CUE_RE.test(trimmed),
    abuseDetected,
    discountOrRefundDemanded,
    explicitConfirmation,
  };

  if (!trimmed) {
    return { intent: "AMBIGUOUS", confidence: 0, flags: baseFlags };
  }

  // Priority 1: Exact standalone STOP / unsubscribe ALWAYS triggers OPT_OUT
  if (EXACT_OPT_OUT_RE.test(trimmed)) {
    return { intent: "OPT_OUT", confidence: 0.99, flags: baseFlags };
  }

  // Priority 2: Explicit opt-out phrase takes precedence over abuse markers
  // (e.g. "This is nonsense, unsubscribe me" / "Stop texting me, this is harassment" -> OPT_OUT)
  if (matchesAny(trimmed, EXPLICIT_OPT_OUT_PHRASES)) {
    return { intent: "OPT_OUT", confidence: 0.96, flags: baseFlags };
  }

  // Priority 3: Abuse / hostility takes precedence over non-opt-out embedded "stop" words
  // (e.g. "You people are useless idiots, stop wasting my time" -> CLOSE_POLITELY, NEVER /opt-out!)
  if (abuseDetected) {
    return { intent: "ABUSE_CLOSE_POLITELY", confidence: 0.95, flags: baseFlags };
  }

  // Priority 4: Unauthorized discount / refund / free delivery demand
  if (discountOrRefundDemanded) {
    return {
      intent: "DISCOUNT_OR_REFUND_DEMAND",
      confidence: 0.95,
      flags: baseFlags,
    };
  }

  // Priority 5: Explicit human escalation request
  if (matchesAny(trimmed, HUMAN_REQUEST_PATTERNS)) {
    return { intent: "HUMAN_REQUEST", confidence: 0.92, flags: baseFlags };
  }

  // Priority 6: Off-topic query
  if (matchesAny(trimmed, OFF_TOPIC_PATTERNS)) {
    return { intent: "OFF_TOPIC_REDIRECT", confidence: 0.92, flags: baseFlags };
  }

  // Priority 7: Confirmation turn handling (when explicitly awaiting confirmation)
  if (awaitingConfirmation) {
    if (explicitConfirmation) {
      return { intent: "CONFIRM_YES", confidence: 0.98, flags: baseFlags };
    }
    if (matchesAny(trimmed, EXPLICIT_CONFIRM_NO_PATTERNS)) {
      return { intent: "CONFIRM_NO", confidence: 0.9, flags: baseFlags };
    }
  }

  // Priority 8: Action-specific intents (with contextual negation guards!)
  const rtoNegated = matchesAny(trimmed, NEGATED_RTO_PATTERNS);
  const prepaidNegated = matchesAny(trimmed, NEGATED_PREPAID_PATTERNS);

  if (!rtoNegated && matchesAny(trimmed, RTO_PATTERNS)) {
    return { intent: "REQUEST_RTO", confidence: 0.9, flags: baseFlags };
  }
  if (!prepaidNegated && matchesAny(trimmed, PREPAID_PATTERNS)) {
    return { intent: "REQUEST_PREPAID", confidence: 0.9, flags: baseFlags };
  }
  if (matchesAny(trimmed, ADDRESS_PATTERNS)) {
    return { intent: "PROVIDE_ADDRESS", confidence: 0.9, flags: baseFlags };
  }
  if (!matchesAny(trimmed, EXPLICIT_OPT_OUT_PHRASES) && matchesAny(trimmed, REATTEMPT_PATTERNS)) {
    return { intent: "PROVIDE_REATTEMPT", confidence: 0.88, flags: baseFlags };
  }

  return { intent: "AMBIGUOUS", confidence: 0.2, flags: baseFlags };
}
