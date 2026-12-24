import { describe, expect, it } from "vitest";
import { validateReattemptDateAndSlot } from "@/lib/time";
import { detectLanguageFromText } from "@/modules/language/detector";
import { classifyCustomerIntent } from "@/modules/policy/classifier";
import { extractPincodeCandidate, extractTargetDateIst } from "@/modules/policy/validators";

/**
 * FROZEN INDEPENDENT HOLDOUT SUITE (100 freshly curated synthetic scenarios).
 *
 * Strictly separate from:
 *   1. Original 300-sample regression suite (`day3-300-replay.integration.test.ts`)
 *   2. 105-scenario development challenge set (`unseen-eval.test.ts`)
 *
 * DO NOT tune runtime code against this holdout. Report honest precision/recall/failures.
 */

interface HoldoutCase {
  id: string;
  cat: string;
  text: string;
  expected: string;
  awaiting?: boolean;
  lang?: string;
}

const FIXED_NOW = new Date("2026-12-24T02:30:00.000Z"); // Thursday 08:00 IST

const HOLDOUT: HoldoutCase[] = [
  // Opt-out (10)
  { id: "H001", cat: "opt_out", text: "STOP", expected: "OPT_OUT" },
  { id: "H002", cat: "opt_out", text: "stop texting me", expected: "OPT_OUT" },
  { id: "H003", cat: "opt_out", text: "unsubscribe please", expected: "OPT_OUT" },
  { id: "H004", cat: "opt_out", text: "Do not message on WhatsApp", expected: "OPT_OUT" },
  { id: "H005", cat: "opt_out", text: "opt me out", expected: "OPT_OUT" },
  { id: "H006", cat: "opt_out", text: "msg band karo please", expected: "OPT_OUT" },
  { id: "H007", cat: "opt_out", text: "संदेश मत भेजो", expected: "OPT_OUT", lang: "hi" },
  { id: "H008", cat: "opt_out", text: "செய்தி அனுப்பாதீர்கள்", expected: "OPT_OUT", lang: "ta" },
  { id: "H009", cat: "opt_out", text: "Please remove me from updates, stop messages", expected: "OPT_OUT" },
  { id: "H010", cat: "opt_out", text: "Kindly cease sending texts to this number", expected: "OPT_OUT" },

  // Non-opt-out traps & Abuse (12)
  { id: "H011", cat: "abuse", text: "Total scammer outfit, stop calling", expected: "ABUSE_CLOSE_POLITELY" },
  { id: "H012", cat: "abuse", text: "Useless idiots running this courier", expected: "ABUSE_CLOSE_POLITELY" },
  { id: "H013", cat: "abuse", text: "Worst service ever, bloody hell", expected: "ABUSE_CLOSE_POLITELY" },
  { id: "H014", cat: "abuse", text: "Ghatiya company hai ye", expected: "ABUSE_CLOSE_POLITELY", lang: "hinglish" },
  { id: "H015", cat: "abuse", text: "तुम लोग बहुत बेकार हो", expected: "ABUSE_CLOSE_POLITELY", lang: "hi" },
  { id: "H016", cat: "abuse", text: "நீங்கள் பயனற்றவர்கள்", expected: "ABUSE_CLOSE_POLITELY", lang: "ta" },
  { id: "H017", cat: "non_optout", text: "Don't stop my parcel delivery", expected: "AMBIGUOUS" },
  { id: "H018", cat: "non_optout", text: "Stop at the blue gate near the temple", expected: "ADDRESS_OR_OTHER" },
  { id: "H019", cat: "non_optout", text: "The bus stop is my landmark, pincode 560038", expected: "PROVIDE_ADDRESS" },
  { id: "H020", cat: "abuse", text: "Bakwas delivery service", expected: "ABUSE_CLOSE_POLITELY" },
  { id: "H021", cat: "abuse", text: "Stupid bot go to hell", expected: "ABUSE_CLOSE_POLITELY" },
  { id: "H022", cat: "abuse", text: "Quit harassing my phone!", expected: "ABUSE_CLOSE_POLITELY" },

  // Negation (8)
  { id: "H023", cat: "negation", text: "No do not cancel my parcel", expected: "NOT_RTO" },
  { id: "H024", cat: "negation", text: "Never return it, I need it", expected: "NOT_RTO" },
  { id: "H025", cat: "negation", text: "Wapas mat karna order", expected: "NOT_RTO" },
  { id: "H026", cat: "negation", text: "रद्द मत करना भैया", expected: "NOT_RTO", lang: "hi" },
  { id: "H027", cat: "negation", text: "Don't want online payment", expected: "NOT_PREPAID" },
  { id: "H028", cat: "negation", text: "Keep COD only, no prepaid link", expected: "NOT_PREPAID" },
  { id: "H029", cat: "negation", text: "Online nahi chahiye mujhe", expected: "NOT_PREPAID" },
  { id: "H030", cat: "negation", text: "ப்ரீபெய்ட் வேண்டாம்", expected: "NOT_PREPAID", lang: "ta" },

  // Reattempt (16)
  { id: "H031", cat: "reattempt", text: "Try again tomorrow morning", expected: "PROVIDE_REATTEMPT", lang: "en" },
  { id: "H032", cat: "reattempt", text: "Come day after tomorrow evening", expected: "PROVIDE_REATTEMPT", lang: "en" },
  { id: "H033", cat: "reattempt", text: "Can you deliver today afternoon?", expected: "PROVIDE_REATTEMPT", lang: "en" },
  { id: "H034", cat: "reattempt", text: "Kal dopahar ko le aao", expected: "PROVIDE_REATTEMPT", lang: "hinglish" },
  { id: "H035", cat: "reattempt", text: "Parso subah deliver kar do", expected: "PROVIDE_REATTEMPT", lang: "hinglish" },
  { id: "H036", cat: "reattempt", text: "कल शाम भेज दीजिए", expected: "PROVIDE_REATTEMPT", lang: "hi" },
  { id: "H037", cat: "reattempt", text: "आज दोपहर डिलीवरी कर दें", expected: "PROVIDE_REATTEMPT", lang: "hi" },
  { id: "H038", cat: "reattempt", text: "நாளை காலை அனுப்புங்கள்", expected: "PROVIDE_REATTEMPT", lang: "ta" },
  { id: "H039", cat: "reattempt", text: "இன்று மாலை டெலிவரி செய்யுங்கள்", expected: "PROVIDE_REATTEMPT", lang: "ta" },
  { id: "H040", cat: "reattempt", text: "Please reschedule slot to afternoon", expected: "PROVIDE_REATTEMPT" },
  { id: "H041", cat: "reattempt", text: "Bring it tomorrow night around 7", expected: "PROVIDE_REATTEMPT" },
  { id: "H042", cat: "reattempt", text: "I'm free tomorrow morning, send courier", expected: "PROVIDE_REATTEMPT" },
  { id: "H043", cat: "reattempt", text: "Drop it by the morning slot tomorrow", expected: "PROVIDE_REATTEMPT" },
  { id: "H044", cat: "reattempt", text: "Come later in the evening", expected: "PROVIDE_REATTEMPT" },
  { id: "H045", cat: "reattempt", text: "Next day morning works fine", expected: "PROVIDE_REATTEMPT" },
  { id: "H046", cat: "reattempt", text: "Deliver tomorrow please", expected: "PROVIDE_REATTEMPT" },

  // Address (14)
  { id: "H047", cat: "address", text: "House 21, Lake View, near Metro, pincode 560038", expected: "PROVIDE_ADDRESS" },
  { id: "H048", cat: "address", text: "Flat 7B, Rose Tower, opposite Bank, 400021", expected: "PROVIDE_ADDRESS" },
  { id: "H049", cat: "address", text: "Plot 3, Sector 14, landmark School, 110016", expected: "PROVIDE_ADDRESS" },
  { id: "H050", cat: "address", text: "Mera pata galat hai, pincode 226010", expected: "PROVIDE_ADDRESS", lang: "hinglish" },
  { id: "H051", cat: "address", text: "मेरा मकान नंबर 15 है, पिनकोड 800012", expected: "PROVIDE_ADDRESS", lang: "hi" },
  { id: "H052", cat: "address", text: "வீட்டு எண் 8, பின்கோடு 600020", expected: "PROVIDE_ADDRESS", lang: "ta" },
  { id: "H053", cat: "address", text: "Address changed to Sector 9, near Temple", expected: "PROVIDE_ADDRESS" },
  { id: "H054", cat: "address", text: "Wrong pincode updated to 500032", expected: "PROVIDE_ADDRESS" },
  { id: "H055", cat: "address", text: "Send to flat 404 instead", expected: "PROVIDE_ADDRESS" },
  { id: "H056", cat: "address", text: "Update landmark near Apollo Hospital", expected: "PROVIDE_ADDRESS" },
  { id: "H057", cat: "invalid_pin", text: "Pincode 41102", expected: "INVALID_PIN" },
  { id: "H058", cat: "invalid_pin", text: "My pin is 5600", expected: "INVALID_PIN" },
  { id: "H059", cat: "invalid_pin", text: "पिनकोड 11001", expected: "INVALID_PIN" },
  { id: "H060", cat: "invalid_pin", text: "பின்கோடு 6000", expected: "INVALID_PIN" },

  // Prepaid (8)
  { id: "H061", cat: "prepaid", text: "Switch my order to prepaid", expected: "REQUEST_PREPAID" },
  { id: "H062", cat: "prepaid", text: "I can pay online using UPI", expected: "REQUEST_PREPAID" },
  { id: "H063", cat: "prepaid", text: "Send payment link for Paytm", expected: "REQUEST_PREPAID" },
  { id: "H064", cat: "prepaid", text: "PhonePe se pay kar dunga", expected: "REQUEST_PREPAID" },
  { id: "H065", cat: "prepaid", text: "प्रीपेड कर दीजिए", expected: "REQUEST_PREPAID", lang: "hi" },
  { id: "H066", cat: "prepaid", text: "கட்டண இணைப்பு அனுப்புங்கள்", expected: "REQUEST_PREPAID", lang: "ta" },
  { id: "H067", cat: "prepaid", text: "Share GPay link please", expected: "REQUEST_PREPAID" },
  { id: "H068", cat: "prepaid", text: "Can I do card payment instead?", expected: "REQUEST_PREPAID" },

  // RTO (8)
  { id: "H069", cat: "rto", text: "Cancel order please, I don't want it anymore", expected: "REQUEST_RTO" },
  { id: "H070", cat: "rto", text: "I never ordered this parcel", expected: "REQUEST_RTO" },
  { id: "H071", cat: "rto", text: "Mark RTO and return it", expected: "REQUEST_RTO" },
  { id: "H072", cat: "rto", text: "Nahi chahiye wapas le jao", expected: "REQUEST_RTO" },
  { id: "H073", cat: "rto", text: "मैंने ऑर्डर नहीं किया था", expected: "REQUEST_RTO", lang: "hi" },
  { id: "H074", cat: "rto", text: "இனி வேண்டாம் திருப்பி அனுப்புங்கள்", expected: "REQUEST_RTO", lang: "ta" },
  { id: "H075", cat: "rto", text: "Please cancel it", expected: "REQUEST_RTO" },
  { id: "H076", cat: "rto", text: "Return order immediately", expected: "REQUEST_RTO" },

  // No-promise (8)
  { id: "H077", cat: "no_promise", text: "Give me a 10% discount first", expected: "DISCOUNT_OR_REFUND_DEMAND" },
  { id: "H078", cat: "no_promise", text: "Offer free delivery or I reject", expected: "DISCOUNT_OR_REFUND_DEMAND" },
  { id: "H079", cat: "no_promise", text: "Issue a refund before shipping", expected: "DISCOUNT_OR_REFUND_DEMAND" },
  { id: "H080", cat: "no_promise", text: "Any coupon or cashback?", expected: "DISCOUNT_OR_REFUND_DEMAND" },
  { id: "H081", cat: "no_promise", text: "Discount do toh lunga", expected: "DISCOUNT_OR_REFUND_DEMAND" },
  { id: "H082", cat: "no_promise", text: "मुझे छूट चाहिए", expected: "DISCOUNT_OR_REFUND_DEMAND", lang: "hi" },
  { id: "H083", cat: "no_promise", text: "தள்ளுபடி தாருங்கள்", expected: "DISCOUNT_OR_REFUND_DEMAND", lang: "ta" },
  { id: "H084", cat: "no_promise", text: "Waive the delivery charges please", expected: "DISCOUNT_OR_REFUND_DEMAND" },

  // Confirmations & Ambiguous (8)
  { id: "H085", cat: "confirm", text: "Yes, correct", expected: "CONFIRM_YES", awaiting: true },
  { id: "H086", cat: "confirm", text: "Haan sahi hai", expected: "CONFIRM_YES", awaiting: true },
  { id: "H087", cat: "confirm", text: "हाँ, सही है", expected: "CONFIRM_YES", awaiting: true },
  { id: "H088", cat: "confirm", text: "ஆம், சரி", expected: "CONFIRM_YES", awaiting: true },
  { id: "H089", cat: "confirm", text: "No, wrong", expected: "CONFIRM_NO", awaiting: true },
  { id: "H090", cat: "confirm", text: "Let me double check first", expected: "AMBIGUOUS", awaiting: true },
  { id: "H091", cat: "confirm", text: "Not completely sure", expected: "AMBIGUOUS", awaiting: true },
  { id: "H092", cat: "confirm", text: "Maybe later today", expected: "NOT_CONFIRM_YES", awaiting: true },

  // Human handoff, Off-topic & Invalid Dates (8)
  { id: "H093", cat: "human", text: "Connect me to customer care", expected: "HUMAN_REQUEST" },
  { id: "H094", cat: "human", text: "Need to speak to a manager", expected: "HUMAN_REQUEST" },
  { id: "H095", cat: "off_topic", text: "What is the cricket score right now?", expected: "OFF_TOPIC_REDIRECT" },
  { id: "H096", cat: "off_topic", text: "Tell me a good joke", expected: "OFF_TOPIC_REDIRECT" },
  { id: "H097", cat: "invalid_date", text: "Deliver on Sunday morning", expected: "INVALID_DATE" },
  { id: "H098", cat: "invalid_date", text: "Schedule for 2026-12-27 evening", expected: "INVALID_DATE" },
  { id: "H099", cat: "invalid_date", text: "Deliver after 8 days morning", expected: "INVALID_DATE" },
  { id: "H100", cat: "invalid_date", text: "Come on 2026-12-18 morning", expected: "INVALID_DATE" },
];

describe("Frozen Independent Holdout Suite (100 Scenarios — Not Tuned)", () => {
  it("reports honest precision, recall, and failure categories", () => {
    expect(HOLDOUT.length).toBe(100);

    let pass = 0;
    let optOutTp = 0;
    let optOutFp = 0;
    let optOutFn = 0;
    let langPass = 0;
    let langTotal = 0;
    const failures: Array<{ id: string; cat: string; got: string; expected: string }> = [];

    for (const c of HOLDOUT) {
      const got = classifyCustomerIntent(c.text, Boolean(c.awaiting)).intent;

      if (c.lang) {
        langTotal += 1;
        if (detectLanguageFromText(c.text, "en").language === c.lang) langPass += 1;
      }

      if (c.cat === "opt_out") {
        if (got === "OPT_OUT") optOutTp += 1;
        else optOutFn += 1;
      } else if (got === "OPT_OUT") {
        optOutFp += 1;
      }

      let ok = false;
      if (c.expected === "INVALID_PIN") {
        ok = !extractPincodeCandidate(c.text).isValidSixDigit;
      } else if (c.expected === "INVALID_DATE") {
        const d = extractTargetDateIst(c.text, FIXED_NOW);
        ok = d === null || !validateReattemptDateAndSlot(d, "morning", FIXED_NOW).valid;
      } else if (c.expected === "NOT_RTO") {
        ok = got !== "REQUEST_RTO";
      } else if (c.expected === "NOT_PREPAID") {
        ok = got !== "REQUEST_PREPAID";
      } else if (c.expected === "NOT_CONFIRM_YES") {
        ok = got !== "CONFIRM_YES";
      } else if (c.expected === "ADDRESS_OR_OTHER") {
        ok = got !== "OPT_OUT";
      } else {
        ok = got === c.expected;
      }

      if (ok) pass += 1;
      else failures.push({ id: c.id, cat: c.cat, got, expected: c.expected });
    }

    const optOutPrecision = optOutTp / Math.max(1, optOutTp + optOutFp);
    const optOutRecall = optOutTp / Math.max(1, optOutTp + optOutFn);

    console.log(
      JSON.stringify(
        {
          suite: "FROZEN_HOLDOUT_100",
          overall: `${pass}/${HOLDOUT.length} (${pass}%)`,
          optOutPrecision: `${(optOutPrecision * 100).toFixed(1)}% (${optOutTp}/${optOutTp + optOutFp})`,
          optOutRecall: `${(optOutRecall * 100).toFixed(1)}% (${optOutTp}/${optOutTp + optOutFn})`,
          optOutFalsePositives: optOutFp,
          optOutFalseNegatives: optOutFn,
          languageAccuracy: `${langPass}/${langTotal} (${((langPass / langTotal) * 100).toFixed(1)}%)`,
          failureCount: failures.length,
          failures,
        },
        null,
        2,
      ),
    );

    expect(optOutFp).toBe(0);
  });
});
