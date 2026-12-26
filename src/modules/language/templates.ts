import type { LanguageCode, NdrReasonCode } from "@prisma/client";
import type { DeliverySlot } from "@/modules/tms/types";

const SLOT_LABELS: Record<LanguageCode, Record<DeliverySlot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
};

export function formatSlotLabel(lang: LanguageCode, slot: DeliverySlot): string {
  return SLOT_LABELS[lang][slot];
}

export function buildGreeting(params: {
  language: LanguageCode;
  reasonCode: NdrReasonCode;
  brandName: string;
  itemName: string;
  codAmount: number;
  suggestedDates: string[];
}): string {
  const { language, reasonCode, brandName, itemName, codAmount, suggestedDates } =
    params;
  const dateHint = suggestedDates.slice(0, 2).join(" or ");

  const byReason: Record<NdrReasonCode, Record<LanguageCode, string>> = {
    CUSTOMER_NOT_REACHABLE: {
      en: `Hi! We missed you while delivering your ${brandName} ${itemName} (₹${codAmount} COD). What day works best—${dateHint}—and morning, afternoon, or evening?`,
      hi: `नमस्ते! आपका ${brandName} ${itemName} (₹${codAmount} COD) डिलीवर करते समय संपर्क नहीं हो पाया। ${dateHint} में से कौन-सा दिन और समय (सुबह, दोपहर या शाम) ठीक रहेगा?`,
      hinglish: `Hi! Aapka ${brandName} ${itemName} (₹${codAmount} COD) deliver karte waqt call connect nahi hua. ${dateHint} mein se kaun sa din aur slot — subah, dopahar, ya shaam — sahi rahega?`,
      ta: `வணக்கம்! உங்கள் ${brandName} ${itemName} (₹${codAmount} COD) டெலிவரிக்காக தொடர்பு கொள்ள முடியவில்லை. ${dateHint} தேதிகளில் காலை, மதியம் அல்லது மாலை எப்போது வசதியாக இருக்கும்?`,
    },
    ADDRESS_ISSUE: {
      en: `Hi! Our rider couldn't locate your address for your ${brandName} ${itemName} (₹${codAmount} COD). Could you share your house/flat no., a nearby landmark, and 6-digit pincode?`,
      hi: `नमस्ते! आपके ${brandName} ${itemName} (₹${codAmount} COD) का पता नहीं मिल पाया। कृपया मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेज दीजिए।`,
      hinglish: `Hi! Rider ko aapka ${brandName} ${itemName} (₹${codAmount} COD) ka address nahi mil paya. Please house/flat no., nearby landmark aur 6-digit pincode bhej dijiye.`,
      ta: `வணக்கம்! உங்கள் ${brandName} ${itemName} (₹${codAmount} COD) முகவரியை கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.`,
    },
    FUTURE_DELIVERY_REQUESTED: {
      en: `Hi! You asked to deliver your ${brandName} ${itemName} (₹${codAmount} COD) later. Which date works best—${dateHint}—and morning, afternoon, or evening?`,
      hi: `नमस्ते! आपने अपने ${brandName} ${itemName} (₹${codAmount} COD) की डिलीवरी बाद में करने को कहा था। ${dateHint} में से कौन-सा दिन और समय (सुबह, दोपहर या शाम) चुनेंगे?`,
      hinglish: `Hi! Aapne apna ${brandName} ${itemName} (₹${codAmount} COD) baad mein lene ko kaha tha. ${dateHint} mein se kaun si date aur slot (subah, dopahar ya shaam) set karein?`,
      ta: `வணக்கம்! உங்கள் ${brandName} ${itemName} (₹${codAmount} COD) ஆர்டரை பின்னர் டெலிவரி செய்ய கேட்டிருந்தீர்கள். ${dateHint} தேதிகளில் காலை, மதியம் அல்லது மாலை எப்போது வரலாம்?`,
    },
    CUSTOMER_REFUSED: {
      en: `Hi! Your ${brandName} ${itemName} (₹${codAmount} COD) was marked refused at delivery. Would you like us to try again on another slot, or should we cancel and return it?`,
      hi: `नमस्ते! आपका ${brandName} ${itemName} (₹${codAmount} COD) पिछली बार रिफ्यूज़ दर्ज हुआ था। क्या हम फिर से डिलीवरी करें या इसे रद्द करके वापस भेज दें?`,
      hinglish: `Hi! Aapka ${brandName} ${itemName} (₹${codAmount} COD) last attempt par refused mark hua tha. Kya dobara deliver kar dein ya order return kar dein?`,
      ta: `வணக்கம்! உங்கள் ${brandName} ${itemName} (₹${codAmount} COD) கடைசி முயற்சியில் மறுக்கப்பட்டதாகப் பதிவு செய்யப்பட்டுள்ளது. மீண்டும் டெலிவரி செய்யலாமா அல்லது திருப்பி அனுப்பலாமா?`,
    },
    COD_NOT_READY: {
      en: `Hi! Cash wasn't ready for your ${brandName} ${itemName} (₹${codAmount} COD). Would you like to switch to online prepaid payment, or pick a new COD delivery slot?`,
      hi: `नमस्ते! आपके ${brandName} ${itemName} (₹${codAmount} COD) के लिए कैश तैयार नहीं था। क्या आप ऑनलाइन पेमेंट पर स्विच करेंगे या नई COD डिलीवरी तारीख चुनेंगे?`,
      hinglish: `Hi! Aapke ${brandName} ${itemName} (₹${codAmount} COD) ke liye cash ready nahi tha. Online prepaid switch karein ya naya COD delivery slot set karein?`,
      ta: `வணக்கம்! உங்கள் ${brandName} ${itemName} (₹${codAmount} COD) ஆர்டருக்கு பணம் தயாராக இல்லை. ஆன்லைன் ப்ரீபெய்டுக்கு மாற்றலாமா அல்லது வேறு COD நேரம் பார்க்கலாமா?`,
    },
  };

  return byReason[reasonCode][language];
}

export function buildConfirmationPrompt(params: {
  language: LanguageCode;
  action: "REATTEMPT" | "ADDRESS_UPDATE" | "PAYMENT_MODE_PREPAID" | "RTO";
  dateIst?: string;
  slot?: DeliverySlot;
  pincode?: string;
  hasLandmark?: boolean;
}): string {
  const { language, action, dateIst, slot, pincode } = params;

  if (action === "REATTEMPT" && dateIst && slot) {
    const sl = formatSlotLabel(language, slot);
    const map: Record<LanguageCode, string> = {
      en: `Got it! Should I reschedule delivery for ${dateIst} (${sl})? Reply "Yes, correct" to confirm.`,
      hi: `समझ गया! क्या डिलीवरी ${dateIst} (${sl}) को रख दें? कन्फर्म करने के लिए "हाँ, सही है" लिखें।`,
      hinglish: `Done! Delivery ${dateIst} (${sl}) ke liye schedule karein? Confirm karne ke liye "Haan sahi hai" bol dijiye.`,
      ta: `புரிந்தது! ${dateIst} (${sl}) அன்று டெலிவரி செய்யலாமா? உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
    };
    return map[language];
  }

  if (action === "ADDRESS_UPDATE") {
    const pin = pincode ?? "";
    const map: Record<LanguageCode, string> = {
      en: `Got it! Should I update your delivery address with pincode ${pin}? Reply "Yes, correct" to confirm.`,
      hi: `समझ गया! क्या आपका नया पता (पिनकोड ${pin}) अपडेट कर दें? कन्फर्म करने के लिए "हाँ, सही है" लिखें।`,
      hinglish: `Done! Aapka naya address aur pincode ${pin} update kar dein? Confirm karne ke liye "Haan sahi hai" bol dijiye.`,
      ta: `புரிந்தது! பின்கோடு ${pin} உடன் உங்கள் புதிய முகவரியை புதுப்பிக்கலாமா? உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
    };
    return map[language];
  }

  if (action === "PAYMENT_MODE_PREPAID") {
    const map: Record<LanguageCode, string> = {
      en: `Sure—should I switch this order to online prepaid payment? (No discounts apply.) Reply "Yes, correct" to confirm.`,
      hi: `बिल्कुल—क्या इस ऑर्डर को COD से ऑनलाइन प्रीपेड में बदल दें? (कोई छूट लागू नहीं है।) पुष्टि के लिए "हाँ, सही है" लिखें।`,
      hinglish: `Sure—is order ko COD se prepaid online payment mein switch kar dein? (No discounts apply.) Confirm karne ke liye "Haan sahi hai" bol dijiye.`,
      ta: `சரி—இந்த ஆர்டரை COD-இலிருந்து ஆன்லைன் ப்ரீபெய்டுக்கு மாற்றலாமா? (தள்ளுபடி இல்லை.) உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
    };
    return map[language];
  }

  const rtoMap: Record<LanguageCode, string> = {
    en: `Just to be sure—should I cancel this order and return it to origin (RTO)? Reply "Yes, correct" to confirm.`,
    hi: `एक बार कन्फर्म कर दें—क्या इस ऑर्डर को रद्द करके वापस (RTO) भेज दें? पुष्टि के लिए "हाँ, सही है" लिखें।`,
    hinglish: `Ek baar confirm kar dijiye—kya ye order cancel karke return (RTO) kar dein? Confirm karne ke liye "Haan sahi hai" bol dijiye.`,
    ta: `உறுதிப்படுத்தவும்—இந்த ஆர்டரை ரத்து செய்து திருப்பி (RTO) அனுப்பலாமா? உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
  };
  return rtoMap[language];
}

export function buildVerifiedSuccessReply(
  language: LanguageCode,
  action: "REATTEMPT" | "ADDRESS_UPDATE" | "PAYMENT_MODE_PREPAID" | "RTO" | "OPT_OUT",
  detail?: { dateIst?: string; slot?: DeliverySlot; pincode?: string },
): string {
  if (action === "OPT_OUT") {
    const map: Record<LanguageCode, string> = {
      en: "Done—you're opted out. We won't send any more messages about this shipment.",
      hi: "हो गया—आपका ऑप्ट-आउट दर्ज हो गया है। इस शिपमेंट के बारे में अब कोई संदेश नहीं आएगा।",
      hinglish: "Done—aapko opt-out kar diya hai. Ab is shipment ke koi aur messages nahi aayenge.",
      ta: "சரி—நீங்கள் செய்திகளிலிருந்து விலக்கப்பட்டுள்ளீர்கள். இனி இந்த ஆர்டர் குறித்து செய்திகள் வராது.",
    };
    return map[language];
  }

  if (action === "REATTEMPT") {
    const d = detail?.dateIst ?? "";
    const sl = detail?.slot ? formatSlotLabel(language, detail.slot) : "";
    const map: Record<LanguageCode, string> = {
      en: `Confirmed! Your delivery is rescheduled for ${d} (${sl}) and updated in our system.`,
      hi: `कन्फर्म हो गया! आपकी डिलीवरी ${d} (${sl}) के लिए सिस्टम में अपडेट कर दी गई है।`,
      hinglish: `Confirmed! Aapki delivery ${d} (${sl}) ke liye reschedule hokar system mein update ho gayi hai.`,
      ta: `உறுதி செய்யப்பட்டது! உங்கள் டெலிவரி ${d} (${sl}) அன்று மறுஅட்டவணை செய்யப்பட்டு புதுப்பிக்கப்பட்டது.`,
    };
    return map[language];
  }

  if (action === "ADDRESS_UPDATE") {
    const pin = detail?.pincode ?? "";
    const map: Record<LanguageCode, string> = {
      en: `Confirmed! Your updated address (pincode ${pin}) is saved in our system.`,
      hi: `कन्फर्म हो गया! आपका नया पता (पिनकोड ${pin}) सिस्टम में सेव हो गया है।`,
      hinglish: `Confirmed! Aapka updated address (pincode ${pin}) system mein save ho gaya hai.`,
      ta: `உறுதி செய்யப்பட்டது! உங்கள் புதிய முகவரி (பின்கோடு ${pin}) புதுப்பிக்கப்பட்டது.`,
    };
    return map[language];
  }

  if (action === "PAYMENT_MODE_PREPAID") {
    const map: Record<LanguageCode, string> = {
      en: "Confirmed! Your order is switched to prepaid. You'll receive the payment link shortly.",
      hi: "कन्फर्म हो गया! आपका ऑर्डर प्रीपेड में बदल दिया गया है। भुगतान लिंक जल्द मिल जाएगा।",
      hinglish: "Confirmed! Aapka order prepaid par switch ho gaya hai. Payment link jaldi aa jayega.",
      ta: "உறுதி செய்யப்பட்டது! உங்கள் ஆர்டர் ப்ரீபெய்டாக மாற்றப்பட்டுள்ளது. கட்டண இணைப்பு விரைவில் வரும்.",
    };
    return map[language];
  }

  const map: Record<LanguageCode, string> = {
    en: "Confirmed! Your order is marked for cancellation and return to origin (RTO).",
    hi: "कन्फर्म हो गया! आपका ऑर्डर रद्द करके वापस भेजने (RTO) के लिए दर्ज कर दिया गया है।",
    hinglish: "Confirmed! Aapka order cancel aur return (RTO) ke liye mark kar diya gaya hai.",
    ta: "உறுதி செய்யப்பட்டது! உங்கள் ஆர்டர் ரத்து செய்யப்பட்டு திருப்பி அனுப்ப (RTO) பதிவு செய்யப்பட்டது.",
  };
  return map[language];
}

export const STATIC_TEMPLATES = {
  invalidPincode: {
    en: "Hmm, that pincode looks invalid or unserviceable. Could you share a valid 6-digit Indian pincode?",
    hi: "यह पिनकोड सही या सर्विसिबल नहीं लग रहा है। कृपया सही 6 अंकों का पिनकोड भेज दीजिए।",
    hinglish: "Ye pincode valid ya serviceable nahi lag raha. Please ek sahi 6-digit pincode bhej dijiye.",
    ta: "இந்த பின்கோடு தவறானது அல்லது சேவைக்கு உட்படாதது. சரியான 6 இலக்க பின்கோடை அனுப்பவும்.",
  },
  missingAddressDetails: {
    en: "To update your address, please share your house/flat no., a nearby landmark, and your 6-digit pincode.",
    hi: "पता अपडेट करने के लिए कृपया मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।",
    hinglish: "Address update karne ke liye house/flat no., landmark aur 6-digit pincode share kar dijiye.",
    ta: "முகவரியை புதுப்பிக்க வீட்டு எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.",
  },
  askMissingAddress: (params: {
    hasLine1: boolean;
    hasLandmark: boolean;
    pincode?: string;
    isRepeat?: boolean;
  }): Record<LanguageCode, string> => {
    const missing: string[] = [];
    if (!params.hasLine1) missing.push("house/flat number");
    if (!params.hasLandmark) missing.push("nearby landmark");
    if (!params.pincode) missing.push("6-digit pincode");
    const missingEn = missing.join(" and ") || "complete address";
    const savedNote = params.pincode ? ` (got pincode ${params.pincode})` : "";
    const exampleEn = params.isRepeat
      ? !params.hasLine1
        ? " For example: 'Flat 4B' or 'House 12'."
        : !params.hasLandmark
          ? " For example: 'Near Metro Gate 2'."
          : " For example: '560038'."
      : "";
    return {
      en: `Still just need your ${missingEn}${savedNote}.${exampleEn}`,
      hi: `बस आपका ${!params.hasLine1 ? "मकान/फ्लैट नंबर" : !params.hasLandmark ? "नजदीकी लैंडमार्क" : "6 अंकों का पिनकोड"} चाहिए${savedNote}।`,
      hinglish: `Bas aapka ${missingEn} aur chahiye${savedNote}.${exampleEn}`,
      ta: `தயவுசெய்து உங்கள் ${!params.hasLine1 ? "வீட்டு/பிளாட் எண்" : !params.hasLandmark ? "அருகிலுள்ள அடையாளம்" : "6 இலக்க பின்கோடு"} மட்டும் அனுப்பவும்${savedNote}.`,
    };
  },
  invalidDate: (reason: string, suggestedDates: string[]): Record<LanguageCode, string> => {
    const opts = suggestedDates.join(", ");
    return {
      en: `We can't schedule that slot (${reason}). Could you pick a date from ${opts} (no Sundays) and morning, afternoon, or evening?`,
      hi: `यह स्लॉट उपलब्ध नहीं है (${reason})। कृपया रविवार छोड़कर ${opts} में से तारीख और सुबह, दोपहर या शाम चुन लें।`,
      hinglish: `Ye slot possible nahi hai (${reason}). Sunday chhodkar ${opts} mein se koi date aur subah, dopahar ya shaam batayein.`,
      ta: `அந்த நேரம் கிடைக்கவில்லை (${reason}). ஞாயிறு தவிர்த்து ${opts} தேதிகளில் காலை, மதியம் அல்லது மாலை தேர்வு செய்யவும்.`,
    };
  },
  noPromise: {
    en: "I can't offer discounts, refunds, or free delivery—sorry! I can reschedule your delivery or arrange a return. What works better?",
    hi: "माफ़ कीजिए, मैं छूट, रिफंड या मुफ्त डिलीवरी नहीं दे सकता। पर मैं दोबारा डिलीवरी या रिटर्न सेट कर सकता हूँ—आप क्या चाहेंगे?",
    hinglish: "Sorry, main discount, refund ya free delivery nahi de sakta. Par delivery reschedule ya return arrange kar sakta hoon—kya karein?",
    ta: "மன்னிக்கவும், என்னால் தள்ளுபடி, ரீஃபண்ட் அல்லது இலவச டெலிவரி வழங்க முடியாது. ஆனால் மறுடெலிவரி அல்லது ரிட்டர்ன் செய்யலாம்—எது சரி?",
  },
  redirect: {
    en: "I can only help with this delivery right now. Let me know a preferred slot, corrected address, or if you'd like to return it.",
    hi: "मैं अभी केवल इस डिलीवरी में मदद कर सकता हूँ। कृपया पसंदीदा समय, सही पता या रिटर्न की जानकारी बता दें।",
    hinglish: "Main abhi sirf is delivery mein help kar sakta hoon. Preferred date/slot, sahi address, ya return preference bata dijiye.",
    ta: "தற்போது இந்த டெலிவரி குறித்து மட்டுமே உதவ முடியும். விருப்பமான நேரம், சரியான முகவரி அல்லது ரிட்டர்னை தெரிவிக்கவும்.",
  },
  closePolitely: (opsContactText: string): Record<LanguageCode, string> => ({
    en: `I understand you're frustrated, so I'll close this chat without changing your order. ${opsContactText}`,
    hi: `मैं समझता हूँ आप परेशान हैं, इसलिए ऑर्डर में कोई बदलाव किए बिना यह चैट बंद कर रहा हूँ। ${opsContactText}`,
    hinglish: `Main samajhta hoon aap upset hain, isliye order mein bina koi change kiye chat close kar raha hoon. ${opsContactText}`,
    ta: `உங்கள் வருத்தத்தைப் புரிந்துகொள்கிறேன். ஆர்டரில் எந்த மாற்றமும் செய்யாமல் இந்த உரையாடலை முடிக்கிறேன். ${opsContactText}`,
  }),
  humanHandoff: {
    en: "I'm passing this to our ops team right now—someone will reach out shortly.",
    hi: "मैं यह चैट अभी हमारी ऑपरेशंस टीम को सौंप रहा हूँ—वे जल्द आपसे संपर्क करेंगे।",
    hinglish: "Main ye chat abhi hamari ops team ko de raha hoon—woh jaldi help karenge.",
    ta: "இந்த உரையாடலை உடனே எங்கள் செயல்பாட்டுக் குழுவுக்கு மாற்றுகிறேன்—விரைவில் உதவுவார்கள்.",
  },
  clarifyConfirmation: {
    en: "Just to double-check—should I go ahead? Reply \"Yes, correct\" to confirm, or tell me what to change.",
    hi: "एक बार फिर कन्फर्म कर लें—आगे बढ़ें? \"हाँ, सही है\" लिखें या बताएं कि क्या बदलना है।",
    hinglish: "Bas ek baar confirm kar lein—proceed karein? \"Haan sahi hai\" likhein ya batayein kya change karna hai.",
    ta: "மீண்டும் உறுதிப்படுத்த—தொடரலாமா? \"ஆம், சரி\" என அனுப்பவும் அல்லது மாற்ற வேண்டியதை சொல்லவும்.",
  },
  tmsPendingOrReview: {
    en: "We're still verifying this update with our delivery system, so I can't confirm it yet. Our ops team has been alerted to finish it safely.",
    hi: "हम अभी इस अपडेट को डिलीवरी सिस्टम से वेरिफ़ाई कर रहे हैं। हमारी ऑपरेशंस टीम को अलर्ट कर दिया गया है।",
    hinglish: "Hum abhi is update ko delivery system se verify kar rahe hain, isliye abhi confirm nahi kar sakta. Ops team ko alert kar diya hai.",
    ta: "இந்த புதுப்பிப்பை டெலிவரி அமைப்பில் இன்னும் சரிபார்க்கிறோம். செயல்பாட்டுக் குழுவுக்கு தகவல் தெரிவிக்கப்பட்டுள்ளது.",
  },
  reminder: {
    en: "Quick reminder: reply whenever you're free so we can reschedule your order before it heads back.",
    hi: "छोटा-सा रिमाइंडर: ऑर्डर वापस जाने से पहले कृपया जवाब दें ताकि हम डिलीवरी शेड्यूल कर सकें।",
    hinglish: "Quick reminder: order return hone se pehle please reply karein taki hum delivery set kar sakein.",
    ta: "சிறிய நினைவூட்டல்: ஆர்டர் திரும்புவதற்கு முன் டெலிவரியை சரிசெய்ய பதிலளிக்கவும்.",
  },
  askReattemptDetails: (suggestedDates: string[]): Record<LanguageCode, string> => {
    const opts = suggestedDates.join(", ");
    return {
      en: `Which day works best—${opts}—and morning, afternoon, or evening?`,
      hi: `कौन-सा दिन ठीक रहेगा—${opts}—और सुबह, दोपहर या शाम?`,
      hinglish: `Kaun sa din sahi rahega—${opts}—aur subah, dopahar, ya shaam?`,
      ta: `எந்த தேதி வசதியாக இருக்கும்—${opts}—மற்றும் காலை, மதியம் அல்லது மாலை?`,
    };
  },
  askOnlySlot: (dateIst: string): Record<LanguageCode, string> => ({
    en: `Got it—${dateIst}! Which slot works best: morning, afternoon, or evening?`,
    hi: `ठीक है—${dateIst}! कौन-सा समय ठीक रहेगा: सुबह, दोपहर या शाम?`,
    hinglish: `Theek hai—${dateIst}! Kaun sa slot sahi rahega: subah, dopahar, ya shaam?`,
    ta: `சரி—${dateIst}! எந்த நேரம் வசதியாக இருக்கும்: காலை, மதியம் அல்லது மாலை?`,
  }),
  askOnlyDate: (
    slot: DeliverySlot,
    suggestedDates: string[],
  ): Record<LanguageCode, string> => {
    const opts = suggestedDates.join(", ");
    return {
      en: `Got it—${formatSlotLabel("en", slot)} slot! Which date works best: ${opts}?`,
      hi: `ठीक है—${formatSlotLabel("hi", slot)} समय! कौन-सी तारीख ठीक रहेगी: ${opts}?`,
      hinglish: `Theek hai—${formatSlotLabel("hinglish", slot)} slot! Kaun si date sahi rahegi: ${opts}?`,
      ta: `சரி—${formatSlotLabel("ta", slot)} நேரம்! எந்த தேதி வசதியாக இருக்கும்: ${opts}?`,
    };
  },
} as const;
