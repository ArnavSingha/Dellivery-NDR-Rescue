import { describe, expect, it } from "vitest";
import { classifyCustomerIntent } from "@/modules/policy/classifier";

describe("Opt-Out Precision/Recall & Multilingual Negation Regressions", () => {
  it("recognizes all required opt-out messages with 100% precision & recall on regression set", () => {
    const cases: Array<{ text: string; expectOptOut: boolean; exact?: string }> = [
      { text: "STOP", expectOptOut: true, exact: "OPT_OUT" },
      { text: "Don't text me again", expectOptOut: true, exact: "OPT_OUT" },
      { text: "Don't text me again please", expectOptOut: true, exact: "OPT_OUT" },
      { text: "Mat bhejo msg yaar band karo", expectOptOut: true, exact: "OPT_OUT" },
      { text: "unsubscibe", expectOptOut: true, exact: "OPT_OUT" },
      { text: "Stop wasting my time", expectOptOut: false, exact: "ABUSE_CLOSE_POLITELY" },
      { text: "Don't stop the delivery", expectOptOut: false },
      { text: "Don't cancel my order", expectOptOut: false },
    ];

    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const c of cases) {
      const got = classifyCustomerIntent(c.text).intent;
      if (c.exact) expect(got).toBe(c.exact);
      const isOptOut = got === "OPT_OUT";
      if (c.expectOptOut && isOptOut) tp += 1;
      else if (!c.expectOptOut && isOptOut) fp += 1;
      else if (c.expectOptOut && !isOptOut) fn += 1;
    }

    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    expect(precision).toBe(1);
    expect(recall).toBe(1);
    expect(fp).toBe(0);
  });

  it("blocks negated RTO and negated prepaid intents across en, hi, hinglish, and ta", () => {
    const rtoNegated = [
      "No don't cancel it",
      "Don't cancel my order",
      "Do not return this parcel",
      "Order cancel mat karo bhai",
      "Wapas mat bhejo please",
      "ऑर्डर रद्द मत कीजिए",
      "ஆர்டரை ரத்து செய்ய வேண்டாம்",
    ];
    for (const txt of rtoNegated) {
      expect(classifyCustomerIntent(txt).intent).not.toBe("REQUEST_RTO");
    }

    const prepaidNegated = [
      "I don't want prepaid",
      "No prepaid, keep it COD",
      "Online nahi chahiye, COD hi rakho",
      "प्रीपेड नहीं चाहिए",
      "ஆன்லைன் வேண்டாம்",
    ];
    for (const txt of prepaidNegated) {
      expect(classifyCustomerIntent(txt).intent).not.toBe("REQUEST_PREPAID");
    }
  });

  it("handles analogous formal opt-out phrases and flags ambiguous possibleOptOut cues", () => {
    expect(classifyCustomerIntent("Please take me off your updates list").intent).toBe("OPT_OUT");
    expect(classifyCustomerIntent("No more messages on this number").intent).toBe("OPT_OUT");
    expect(classifyCustomerIntent("Do not contact me further").intent).toBe("OPT_OUT");
    expect(classifyCustomerIntent("Sampark mat karo mujhse").intent).toBe("OPT_OUT");

    const amb = classifyCustomerIntent("Please remove my number");
    expect(amb.intent).toBe("AMBIGUOUS");
    expect(amb.flags.possibleOptOut).toBe(true);
  });
});
