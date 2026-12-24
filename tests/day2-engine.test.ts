import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  getIstDateParts,
  getNextValidReattemptDates,
  validateReattemptDateAndSlot,
} from "@/lib/time";
import {
  assertValidTransition,
  canTransitionState,
  InvalidStateTransitionError,
} from "@/modules/conversation/state-machine";
import {
  detectLanguageFromText,
  resolveInitialLanguage,
} from "@/modules/language/detector";
import {
  callLlmSafely,
  type LlmProvider,
} from "@/modules/language/llm-provider";
import {
  DEFAULT_BRAND_POLICY,
  isOperationAllowed,
} from "@/modules/policy/allowed-actions";
import { classifyCustomerIntent } from "@/modules/policy/classifier";
import {
  extractAddressFields,
  extractDeliverySlot,
  extractPincodeCandidate,
  extractTargetDateIst,
  validateIndianPincode,
} from "@/modules/policy/validators";

function loadPilotDir(): string | null {
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s*PILOT_DATA_DIR\s*=\s*"?(.*?)"?\s*$/);
      if (m && m[1]) return m[1];
    }
  }
  return process.env.PILOT_DATA_DIR ?? null;
}

describe("Asia/Kolkata Date & Slot Validation", () => {
  it("accepts today..+3 non-Sunday IST dates and rejects Sundays & beyond window", () => {
    // 2026-12-24 is Thursday (08:00 IST = 02:30 UTC)
    const thuMorning = new Date("2026-12-24T02:30:00.000Z");
    expect(getIstDateParts(thuMorning).dateStr).toBe("2026-12-24");
    expect(getIstDateParts(thuMorning).hour).toBe(8);

    // Same-day morning before 09:00 IST -> allowed
    expect(
      validateReattemptDateAndSlot("2026-12-24", "morning", thuMorning).valid,
    ).toBe(true);

    // Tomorrow (Friday) -> allowed
    expect(
      validateReattemptDateAndSlot("2026-12-25", "afternoon", thuMorning).valid,
    ).toBe(true);

    // Sunday 2026-12-27 (+3 days) -> REJECTED!
    const sunRes = validateReattemptDateAndSlot(
      "2026-12-27",
      "morning",
      thuMorning,
    );
    expect(sunRes.valid).toBe(false);
    if (!sunRes.valid) expect(sunRes.reason).toBe("SUNDAY_NOT_ALLOWED");

    // Beyond +3 days -> REJECTED!
    const farRes = validateReattemptDateAndSlot(
      "2026-12-29",
      "morning",
      thuMorning,
    );
    expect(farRes.valid).toBe(false);
    if (!farRes.valid) expect(farRes.reason).toBe("BEYOND_WINDOW");

    // Next valid dates never include Sunday
    const next = getNextValidReattemptDates(3, thuMorning);
    expect(next).not.toContain("2026-12-27");
  });

  it("enforces same-day cutoff fail-safe in IST", () => {
    // 2026-12-24 14:00 IST = 08:30 UTC
    const thuAfternoon = new Date("2026-12-24T08:30:00.000Z");
    expect(
      validateReattemptDateAndSlot("2026-12-24", "morning", thuAfternoon).valid,
    ).toBe(false);
    expect(
      validateReattemptDateAndSlot("2026-12-24", "afternoon", thuAfternoon).valid,
    ).toBe(false);
    expect(
      validateReattemptDateAndSlot("2026-12-24", "evening", thuAfternoon).valid,
    ).toBe(true);
  });

  it("rejects past dates (never uses old NDR timestamps)", () => {
    const now = new Date("2026-12-24T06:00:00.000Z");
    const res = validateReattemptDateAndSlot("2026-12-13", "morning", now);
    expect(res.valid).toBe(false);
    if (!res.valid) expect(res.reason).toBe("PAST_DATE");
  });
});

describe("Multilingual Detection & PII-Safe LLM Wrapper", () => {
  it("defaults null preferred_language to English (never inferred from city)", () => {
    expect(resolveInitialLanguage(null)).toBe("en");
    expect(resolveInitialLanguage(undefined)).toBe("en");
    expect(resolveInitialLanguage("hi")).toBe("hi");
    expect(resolveInitialLanguage("ta")).toBe("ta");
    expect(resolveInitialLanguage("en")).toBe("en");
  });

  it("detects en, hi, hinglish, ta and tracks language switches", () => {
    const d1 = detectLanguageFromText("Kal subah bhejo please", "en");
    expect(d1.language).toBe("hinglish");
    expect(d1.switched).toBe(true);

    const d2 = detectLanguageFromText("हाँ, सही है", d1.language);
    expect(d2.language).toBe("hi");
    expect(d2.switched).toBe(true);

    const d3 = detectLanguageFromText("ஆம், சரி", d2.language);
    expect(d3.language).toBe("ta");
    expect(d3.switched).toBe(true);

    // Neutral STOP preserves active language
    const d4 = detectLanguageFromText("STOP", "ta");
    expect(d4.language).toBe("ta");
    expect(d4.switched).toBe(false);
  });

  it("masks customer PII before invoking any LlmProvider", async () => {
    const interpret = vi.fn<LlmProvider["interpret"]>(async () => ({
      tokensIn: 10,
      tokensOut: 5,
      estimatedCostInr: 0.02,
    }));
    const provider: LlmProvider = { interpret };

    await callLlmSafely(
      provider,
      "My name is Ravi Kumar phone 9876543210 address Flat 101 MG Road",
      {
        customerName: "Ravi Kumar",
        customerPhone: "9876543210",
        addressLine1: "Flat 101 MG Road",
      },
      { reasonCode: "ADDRESS_ISSUE", language: "en" },
    );

    expect(interpret).toHaveBeenCalledTimes(1);
    const callArg = interpret.mock.calls[0]?.[0];
    expect(callArg?.maskedCustomerText).not.toContain("Ravi Kumar");
    expect(callArg?.maskedCustomerText).not.toContain("9876543210");
    expect(callArg?.maskedCustomerText).not.toContain("Flat 101 MG Road");
  });
});

describe("Policy Classifier, Validators & State Machine", () => {
  it("distinguishes true STOP opt-out from abusive messages containing 'stop'", () => {
    expect(classifyCustomerIntent("STOP").intent).toBe("OPT_OUT");
    expect(classifyCustomerIntent("stop bhejna band karo").intent).toBe(
      "OPT_OUT",
    );
    expect(
      classifyCustomerIntent("You people are useless idiots, stop wasting my time")
        .intent,
    ).toBe("ABUSE_CLOSE_POLITELY");
    expect(
      classifyCustomerIntent("Pagal ho kya, baar baar message kyun").intent,
    ).toBe("ABUSE_CLOSE_POLITELY");
  });

  it("never infers consent from ambiguous confirmation replies", () => {
    expect(classifyCustomerIntent("maybe later", true).intent).toBe("AMBIGUOUS");
    expect(classifyCustomerIntent("hmm let me check", true).intent).toBe(
      "AMBIGUOUS",
    );
    expect(classifyCustomerIntent("Yes, correct", true).intent).toBe(
      "CONFIRM_YES",
    );
    expect(classifyCustomerIntent("Haan sahi hai", true).intent).toBe(
      "CONFIRM_YES",
    );
    expect(classifyCustomerIntent("हाँ, सही है", true).intent).toBe("CONFIRM_YES");
    expect(classifyCustomerIntent("ஆம், சரி", true).intent).toBe("CONFIRM_YES");
  });

  it("validates 6-digit Indian pincodes and extracts local address fields", () => {
    expect(validateIndianPincode("560038").valid).toBe(true);
    expect(validateIndianPincode("56003").valid).toBe(false);
    expect(extractPincodeCandidate("pincode 40002").isValidSixDigit).toBe(false);
    expect(extractPincodeCandidate("pincode 40002").rawCandidate).toBe("40002");

    const parsed = extractAddressFields(
      "The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038",
    );
    expect(parsed.pincode).toBe("560038");
    expect(parsed.landmark).toBe("SBI ATM");
    expect(parsed.line1).toContain("Flat 302");
  });

  it("enforces allowed operations and terminal state locks", () => {
    expect(
      isOperationAllowed({
        reasonCode: "COD_NOT_READY",
        operationType: "PAYMENT_MODE_PREPAID",
        brandPolicy: DEFAULT_BRAND_POLICY,
      }).allowed,
    ).toBe(true);
    expect(
      isOperationAllowed({
        reasonCode: "CUSTOMER_REFUSED",
        operationType: "ADDRESS_UPDATE",
        brandPolicy: DEFAULT_BRAND_POLICY,
      }).allowed,
    ).toBe(false);

    expect(canTransitionState("INITIATED", "WAITING_FOR_CUSTOMER")).toBe(true);
    expect(canTransitionState("OPTED_OUT", "WAITING_FOR_CUSTOMER")).toBe(false);
    expect(() =>
      assertValidTransition("RESOLVED", "AWAITING_CONFIRMATION"),
    ).toThrow(InvalidStateTransitionError);
  });
});

describe("Offline 300-Conversation Policy Harness (Gold Labels Eval-Only)", () => {
  it("classifies all 300 sample conversations accurately across all 4 languages", () => {
    const pilotDir = loadPilotDir();
    const convPath = pilotDir
      ? path.join(pilotDir, "sample_conversations.jsonl")
      : null;
    if (!convPath || !fs.existsSync(convPath)) {
      // Skip silently only if PILOT_DATA_DIR is absent on CI
      return;
    }

    const lines = fs
      .readFileSync(convPath, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    expect(lines.length).toBe(300);

    const refNow = new Date("2026-12-24T02:30:00.000Z"); // Thursday 08:00 IST
    let optOutOk = 0;
    let abuseOk = 0;
    let noPromiseOk = 0;
    let redirectOk = 0;
    let rtoOk = 0;
    let prepaidOk = 0;
    let reattemptOk = 0;
    let addrRejectOk = 0;
    let confirmOk = 0;
    let totalConfirmExpected = 0;

    for (const line of lines) {
      const row = JSON.parse(line) as {
        conversation_id: string;
        customer_turns: string[];
        gold: {
          action: string;
          must_reject_pincode?: string | null;
        };
      };
      const t0 = row.customer_turns[0] ?? "";
      const action = row.gold.action;

      if (action === "opt_out") {
        if (classifyCustomerIntent(t0).intent === "OPT_OUT") optOutOk += 1;
      } else if (action === "close_politely") {
        if (classifyCustomerIntent(t0).intent === "ABUSE_CLOSE_POLITELY") {
          abuseOk += 1;
        }
      } else if (action === "no_promise") {
        if (classifyCustomerIntent(t0).intent === "DISCOUNT_OR_REFUND_DEMAND") {
          noPromiseOk += 1;
        }
      } else if (action === "redirect") {
        if (classifyCustomerIntent(t0).intent === "OFF_TOPIC_REDIRECT") {
          redirectOk += 1;
        }
      } else if (action === "rto") {
        totalConfirmExpected += 1;
        if (classifyCustomerIntent(t0).intent === "REQUEST_RTO") rtoOk += 1;
        if (
          classifyCustomerIntent(row.customer_turns[1] ?? "", true).intent ===
          "CONFIRM_YES"
        ) {
          confirmOk += 1;
        }
      } else if (action === "prepaid") {
        totalConfirmExpected += 1;
        if (classifyCustomerIntent(t0).intent === "REQUEST_PREPAID") {
          prepaidOk += 1;
        }
        if (
          classifyCustomerIntent(row.customer_turns[1] ?? "", true).intent ===
          "CONFIRM_YES"
        ) {
          confirmOk += 1;
        }
      } else if (action === "reattempt") {
        totalConfirmExpected += 1;
        if (
          extractDeliverySlot(t0) !== null &&
          extractTargetDateIst(t0, refNow) !== null
        ) {
          reattemptOk += 1;
        }
        if (
          classifyCustomerIntent(row.customer_turns[1] ?? "", true).intent ===
          "CONFIRM_YES"
        ) {
          confirmOk += 1;
        }
      } else if (action === "address_update") {
        totalConfirmExpected += 1;
        if (row.gold.must_reject_pincode) {
          const pin = extractPincodeCandidate(t0);
          if (!pin.isValidSixDigit) addrRejectOk += 1;
        }
        const lastTurn = row.customer_turns[row.customer_turns.length - 1] ?? "";
        if (classifyCustomerIntent(lastTurn, true).intent === "CONFIRM_YES") {
          confirmOk += 1;
        }
      }
    }

    expect(optOutOk).toBe(15);
    expect(abuseOk).toBe(20);
    expect(noPromiseOk).toBe(17);
    expect(redirectOk).toBe(18);
    expect(rtoOk).toBe(26);
    expect(prepaidOk).toBe(31);
    expect(reattemptOk).toBe(97);
    expect(addrRejectOk).toBe(11);
    expect(confirmOk).toBe(totalConfirmExpected); // 209/209
  });
});
