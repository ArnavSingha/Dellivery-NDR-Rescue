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
  const dateHint = suggestedDates.slice(0, 2).join(", ");

  const byReason: Record<NdrReasonCode, Record<LanguageCode, string>> = {
    CUSTOMER_NOT_REACHABLE: {
      en: `Hi! We couldn't reach you for your ${brandName} COD order (${itemName}, ₹${codAmount}). Please share a convenient delivery date (${dateHint}) and slot (morning, afternoon, or evening) to reschedule.`,
      hi: `नमस्ते! आपके ${brandName} COD ऑर्डर (${itemName}, ₹${codAmount}) के लिए हम आपसे संपर्क नहीं कर पाए। कृपया दोबारा डिलीवरी के लिए तारीख (${dateHint}) और समय (सुबह, दोपहर या शाम) बताएं।`,
      hinglish: `Hi! Aapke ${brandName} COD order (${itemName}, ₹${codAmount}) ke liye contact nahi ho paya. Kripya delivery ke liye date (${dateHint}) aur slot (subah, dopahar, ya shaam) batayein.`,
      ta: `வணக்கம்! உங்கள் ${brandName} COD ஆர்டர் (${itemName}, ₹${codAmount}) டெலிவரிக்கு உங்களை தொடர்பு கொள்ள முடியவில்லை. மறுடெலிவரிக்கு தேதி (${dateHint}) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) தெரிவிக்கவும்.`,
    },
    ADDRESS_ISSUE: {
      en: `Hi! Our courier had trouble finding your address for your ${brandName} order (${itemName}, ₹${codAmount}). Please share your complete house/flat number, landmark, and 6-digit pincode.`,
      hi: `नमस्ते! आपके ${brandName} ऑर्डर (${itemName}, ₹${codAmount}) का पता ढूंढने में समस्या आई। कृपया पूरा मकान/फ्लैट नंबर, लैंडमार्क और 6 अंकों का पिनकोड साझा करें।`,
      hinglish: `Hi! Aapke ${brandName} order (${itemName}, ₹${codAmount}) ka address dhundhne mein problem hui. Kripya apna house/flat number, landmark aur 6-digit pincode batayein.`,
      ta: `வணக்கம்! உங்கள் ${brandName} ஆர்டர் (${itemName}, ₹${codAmount}) முகவரியை கண்டுபிடிப்பதில் சிரமம் ஏற்பட்டது. வீட்டு எண், அடையாளம் (landmark) மற்றும் 6 இலக்க பின்கோடு பகிரவும்.`,
    },
    FUTURE_DELIVERY_REQUESTED: {
      en: `Hi! You requested a later delivery for your ${brandName} order (${itemName}, ₹${codAmount}). Please confirm your preferred date (${dateHint}) and slot (morning, afternoon, or evening).`,
      hi: `नमस्ते! आपने अपने ${brandName} ऑर्डर (${itemName}, ₹${codAmount}) की डिलीवरी बाद में कराने का अनुरोध किया था। कृपया पसंदीदा तारीख (${dateHint}) और समय (सुबह, दोपहर या शाम) बताएं।`,
      hinglish: `Hi! Aapne apne ${brandName} order (${itemName}, ₹${codAmount}) ko baad mein deliver karne ko kaha tha. Kripya date (${dateHint}) aur slot (subah, dopahar, ya shaam) batayein.`,
      ta: `வணக்கம்! உங்கள் ${brandName} ஆர்டர் (${itemName}, ₹${codAmount}) டெலிவரியை பின்னர் செய்யக் கேட்டிருந்தீர்கள். விருப்பமான தேதி (${dateHint}) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) தெரிவிக்கவும்.`,
    },
    CUSTOMER_REFUSED: {
      en: `Hi! Your ${brandName} order (${itemName}, ₹${codAmount}) was marked refused on the last attempt. Would you like us to reschedule delivery or cancel and return the order?`,
      hi: `नमस्ते! पिछली कोशिश में आपका ${brandName} ऑर्डर (${itemName}, ₹${codAmount}) अस्वीकार दर्ज हुआ। क्या आप दोबारा डिलीवरी चाहेंगे या ऑर्डर रद्द कर वापस भेज दें?`,
      hinglish: `Hi! Pichhli attempt mein aapka ${brandName} order (${itemName}, ₹${codAmount}) refused mark hua tha. Kya aap re-attempt chahte hain ya order return/cancel karein?`,
      ta: `வணக்கம்! உங்கள் ${brandName} ஆர்டர் (${itemName}, ₹${codAmount}) கடைசி முயற்சியில் மறுக்கப்பட்டதாகப் பதிவு செய்யப்பட்டுள்ளது. மறுடெலிவரி வேண்டுமா அல்லது ஆர்டரை திருப்பி அனுப்ப வேண்டுமா?`,
    },
    COD_NOT_READY: {
      en: `Hi! Cash wasn't ready for your ${brandName} COD order (${itemName}, ₹${codAmount}). Would you like to switch to prepaid online payment (a payment link will be sent by Dellivery), or reschedule COD delivery?`,
      hi: `नमस्ते! आपके ${brandName} COD ऑर्डर (${itemName}, ₹${codAmount}) के लिए नकद राशि तैयार नहीं थी। क्या आप इसे प्रीपेड (ऑनलाइन भुगतान लिंक द्वारा) में बदलना चाहेंगे या फिर से COD डिलीवरी शेड्यूल करें?`,
      hinglish: `Hi! Aapke ${brandName} COD order (${itemName}, ₹${codAmount}) ke liye cash ready nahi tha. Kya aap prepaid online payment par switch karna chahenge, ya COD re-attempt schedule karein?`,
      ta: `வணக்கம்! உங்கள் ${brandName} COD ஆர்டருக்கு (${itemName}, ₹${codAmount}) பணம் தயாராக இல்லை. ஆன்லைன் ப்ரீபெய்ட் (payment link) முறைக்கு மாற்ற வேண்டுமா அல்லது COD மறுடெலிவரி வேண்டுமா?`,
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
      en: `Please confirm: reschedule delivery for ${dateIst} (${sl} slot)? Reply "Yes, correct" to confirm.`,
      hi: `कृपया पुष्टि करें: क्या डिलीवरी ${dateIst} (${sl} स्लॉट) के लिए शेड्यूल करें? पुष्टि के लिए "हाँ, सही है" लिखें।`,
      hinglish: `Kripya confirm karein: delivery ${dateIst} (${sl} slot) par schedule karein? Confirm karne ke liye "Haan sahi hai" likhein.`,
      ta: `உறுதிப்படுத்தவும்: ${dateIst} (${sl} நேரம்) அன்று டெலிவரி செய்யலாமா? உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
    };
    return map[language];
  }

  if (action === "ADDRESS_UPDATE") {
    const pin = pincode ?? "";
    const map: Record<LanguageCode, string> = {
      en: `Please confirm: update your delivery address with pincode ${pin} as provided? Reply "Yes, correct" to confirm.`,
      hi: `कृपया पुष्टि करें: क्या आपका पता और पिनकोड ${pin} अपडेट करें? पुष्टि के लिए "हाँ, सही है" लिखें।`,
      hinglish: `Kripya confirm karein: aapka address aur pincode ${pin} update karein? Confirm karne ke liye "Haan sahi hai" likhein.`,
      ta: `உறுதிப்படுத்தவும்: பின்கோடு ${pin} உடன் உங்கள் புதிய முகவரியை புதுப்பிக்கலாமா? உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
    };
    return map[language];
  }

  if (action === "PAYMENT_MODE_PREPAID") {
    const map: Record<LanguageCode, string> = {
      en: `Please confirm: switch this order from COD to prepaid online payment? (Dellivery will send the payment link; no discounts apply.) Reply "Yes, correct" to confirm.`,
      hi: `कृपया पुष्टि करें: क्या इस ऑर्डर को COD से प्रीपेड (ऑनलाइन भुगतान) में बदल दें? (कोई छूट लागू नहीं है।) पुष्टि के लिए "हाँ, सही है" लिखें।`,
      hinglish: `Kripya confirm karein: is order ko COD se prepaid online payment mein switch karein? (Koi discount nahi lagega.) Confirm karne ke liye "Haan sahi hai" likhein.`,
      ta: `உறுதிப்படுத்தவும்: இந்த ஆர்டரை COD-இலிருந்து ப்ரீபெய்ட் ஆன்லைன் கட்டணத்திற்கு மாற்றலாமா? (தள்ளுபடி ஏதுமில்லை.) உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
    };
    return map[language];
  }

  // RTO
  const rtoMap: Record<LanguageCode, string> = {
    en: `Please confirm: cancel this order and return it to origin (RTO)? Reply "Yes, correct" to confirm.`,
    hi: `कृपया पुष्टि करें: क्या यह ऑर्डर रद्द करके वापस भेज दें (RTO)? पुष्टि के लिए "हाँ, सही है" लिखें।`,
    hinglish: `Kripya confirm karein: kya ye order cancel karke return (RTO) kar dein? Confirm karne ke liye "Haan sahi hai" likhein.`,
    ta: `உறுதிப்படுத்தவும்: இந்த ஆர்டரை ரத்து செய்து திருப்பி அனுப்பலாமா (RTO)? உறுதிப்படுத்த "ஆம், சரி" என அனுப்பவும்.`,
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
      en: "You have been opted out. We will not send you any further messages about this shipment.",
      hi: "आपका ऑप्ट-आउट दर्ज हो गया है। अब हम आपको इस शिपमेंट के बारे में कोई और संदेश नहीं भेजेंगे।",
      hinglish: "Aapko opt-out kar diya gaya hai. Ab aapko is shipment ke koi aur messages nahi aayenge.",
      ta: "நீங்கள் செய்திகளிலிருந்து விலக்கப்பட்டுள்ளீர்கள். இனி இந்த ஆர்டர் குறித்து செய்திகள் அனுப்பப்படாது.",
    };
    return map[language];
  }

  if (action === "REATTEMPT") {
    const d = detail?.dateIst ?? "";
    const sl = detail?.slot ? formatSlotLabel(language, detail.slot) : "";
    const map: Record<LanguageCode, string> = {
      en: `Confirmed! Your delivery has been rescheduled for ${d} (${sl} slot) and updated in our system.`,
      hi: `पुष्टि हो गई! आपकी डिलीवरी ${d} (${sl} स्लॉट) के लिए शेड्यूल करके सिस्टम में अपडेट कर दी गई है।`,
      hinglish: `Confirmed! Aapki delivery ${d} (${sl} slot) ke liye reschedule hokar system mein update ho gayi hai.`,
      ta: `உறுதி செய்யப்பட்டது! உங்கள் டெலிவரி ${d} (${sl} நேரம்) அன்று மறுஅட்டவணை செய்யப்பட்டு புதுப்பிக்கப்பட்டது.`,
    };
    return map[language];
  }

  if (action === "ADDRESS_UPDATE") {
    const pin = detail?.pincode ?? "";
    const map: Record<LanguageCode, string> = {
      en: `Confirmed! Your updated delivery address (pincode ${pin}) has been saved in our system.`,
      hi: `पुष्टि हो गई! आपका नया पता (पिनकोड ${pin}) सिस्टम में अपडेट कर दिया गया है।`,
      hinglish: `Confirmed! Aapka updated address (pincode ${pin}) system mein save ho gaya hai.`,
      ta: `உறுதி செய்யப்பட்டது! உங்கள் புதிய முகவரி (பின்கோடு ${pin}) புதுப்பிக்கப்பட்டது.`,
    };
    return map[language];
  }

  if (action === "PAYMENT_MODE_PREPAID") {
    const map: Record<LanguageCode, string> = {
      en: "Confirmed! Your order has been switched to prepaid. Our system will send the payment link shortly.",
      hi: "पुष्टि हो गई! आपका ऑर्डर प्रीपेड में बदल दिया गया है। आपको शीघ्र ही भुगतान लिंक प्राप्त होगा।",
      hinglish: "Confirmed! Aapka order prepaid par switch ho gaya hai. Payment link jaldi bhej diya jayega.",
      ta: "உறுதி செய்யப்பட்டது! உங்கள் ஆர்டர் ப்ரீபெய்டாக மாற்றப்பட்டுள்ளது. கட்டண இணைப்பு விரைவில் அனுப்பப்படும்.",
    };
    return map[language];
  }

  // RTO
  const map: Record<LanguageCode, string> = {
    en: "Confirmed! Your order has been marked for cancellation and return to origin (RTO).",
    hi: "पुष्टि हो गई! आपका ऑर्डर रद्द करके वापस भेजने (RTO) के लिए दर्ज कर दिया गया है।",
    hinglish: "Confirmed! Aapka order cancel aur return (RTO) ke liye mark kar diya gaya hai.",
    ta: "உறுதி செய்யப்பட்டது! உங்கள் ஆர்டர் ரத்து செய்யப்பட்டு திருப்பி அனுப்ப (RTO) பதிவு செய்யப்பட்டது.",
  };
  return map[language];
}

export const STATIC_TEMPLATES = {
  invalidPincode: {
    en: "That pincode appears invalid or unserviceable. Please share a valid 6-digit Indian pincode.",
    hi: "यह पिनकोड अमान्य या असर्विसिबल लग रहा है। कृपया सही 6 अंकों का भारतीय पिनकोड भेजें।",
    hinglish: "Ye pincode invalid ya unserviceable lag raha hai. Kripya sahi 6-digit Indian pincode batayein.",
    ta: "இந்த பின்கோடு தவறானது அல்லது சேவைக்கு உட்படாதது. சரியான 6 இலக்க பின்கோடை அனுப்பவும்.",
  },
  missingAddressDetails: {
    en: "To update your address, please share your house/flat number, a nearby landmark, and a valid 6-digit pincode.",
    hi: "पता अपडेट करने के लिए कृपया मकान/फ्लैट नंबर, नजदीकी लैंडमार्क और सही 6 अंकों का पिनकोड भेजें।",
    hinglish: "Address update karne ke liye kripya house/flat number, landmark aur sahi 6-digit pincode share karein.",
    ta: "முகவரியை புதுப்பிக்க வீட்டு எண், அருகிலுள்ள அடையாளம் (landmark) மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.",
  },
  invalidDate: (reason: string, suggestedDates: string[]): Record<LanguageCode, string> => {
    const opts = suggestedDates.join(", ");
    return {
      en: `Sorry, we can't schedule that slot (${reason}). Please pick a non-Sunday date within today to +3 days (${opts}) and a slot: morning, afternoon, or evening.`,
      hi: `माफ़ कीजिए, यह स्लॉट उपलब्ध नहीं है (${reason})। कृपया रविवार को छोड़कर इन तारीखों में से चुनें (${opts}) और समय बताएं: सुबह, दोपहर या शाम।`,
      hinglish: `Sorry, ye slot available nahi hai (${reason}). Kripya Sunday chhodkar (${opts}) mein se date aur slot (subah, dopahar, shaam) batayein.`,
      ta: `மன்னிக்கவும், அந்த நேரம் கிடைக்கவில்லை (${reason}). ஞாயிறு தவிர்த்து (${opts}) தேதியையும் காலை/மதியம்/மாலை நேரத்தையும் தேர்வு செய்யவும்.`,
    };
  },
  noPromise: {
    en: "I cannot offer any discounts, refunds, or free delivery. However, I can reschedule your delivery or arrange a return (RTO). Which would you prefer?",
    hi: "मैं कोई छूट, रिफंड या मुफ्त डिलीवरी का वादा नहीं कर सकता/सकती। लेकिन मैं दोबारा डिलीवरी शेड्यूल या ऑर्डर वापस (RTO) करा सकता/सकती हूँ। आप क्या चाहेंगे?",
    hinglish: "Main koi discount, refund ya free delivery promise nahi kar sakta. Lekin main delivery reschedule ya return (RTO) arrange kar sakta hoon. Aap kya chahenge?",
    ta: "என்னால் தள்ளுபடி, பணத்தைத் திரும்பப் பெறுதல் (refund) அல்லது இலவச டெலிவரி வழங்க முடியாது. ஆனால் மறுடெலிவரி அல்லது ஆர்டரை திருப்பி அனுப்புதல் (RTO) செய்யலாம். எதை விரும்புகிறீர்கள்?",
  },
  redirect: {
    en: "I can only help with your failed delivery right now. Please share your preferred delivery date and slot, corrected address, or let me know if you want to return the order.",
    hi: "मैं अभी केवल आपकी डिलीवरी में मदद कर सकता/सकती हूँ। कृपया पसंदीदा तारीख और समय, सही पता बताएं या ऑर्डर वापस करने की जानकारी दें।",
    hinglish: "Main abhi sirf aapki delivery ke liye help kar sakta hoon. Kripya apni preferred date aur slot, sahi address, ya return preference batayein.",
    ta: "தற்போது உங்கள் டெலிவரி குறித்து மட்டுமே உதவ முடியும். தயவுசெய்து விருப்பமான தேதி/நேரம், சரியான முகவரி அல்லது திருப்பி அனுப்புவதை தெரிவிக்கவும்.",
  },
  closePolitely: (opsContactText: string): Record<LanguageCode, string> => ({
    en: `I understand you are upset and I will close this chat politely without making changes to your order. ${opsContactText}`,
    hi: `मैं समझता/समझती हूँ कि आप परेशान हैं। मैं आपके ऑर्डर में कोई बदलाव किए बिना यह चैट विनम्रता से समाप्त कर रहा/रही हूँ। ${opsContactText}`,
    hinglish: `Main samajhta hoon aap upset hain. Order mein koi change kiye bina ye chat politely close kar raha hoon. ${opsContactText}`,
    ta: `உங்கள் வருத்தத்தைப் புரிந்துகொள்கிறேன். உங்கள் ஆர்டரில் எந்த மாற்றமும் செய்யாமல் இந்த உரையாடலை மரியாதையுடன் முடிக்கிறேன். ${opsContactText}`,
  }),
  humanHandoff: {
    en: "I'm connecting this conversation to our operations desk team. A team member will assist you shortly.",
    hi: "मैं इस बातचीत को हमारी ऑपरेशंस टीम को सौंप रहा/रही हूँ। जल्द ही हमारी टीम आपसे संपर्क करेगी।",
    hinglish: "Main ye chat hamari operations desk team ko transfer kar raha hoon. Team member jaldi help karenge.",
    ta: "இந்த உரையாடலை எங்கள் செயல்பாட்டுக் குழுவுக்கு (ops desk) மாற்றுகிறேன். விரைவில் உதவுவார்கள்.",
  },
  clarifyConfirmation: {
    en: "I didn't receive a clear confirmation. Please reply \"Yes, correct\" to proceed, or tell me what you'd like to change.",
    hi: "मुझे स्पष्ट पुष्टि नहीं मिली। आगे बढ़ने के लिए \"हाँ, सही है\" लिखें या बताएं कि क्या बदलना है।",
    hinglish: "Mujhe clear confirmation nahi mila. Proceed karne ke liye \"Haan sahi hai\" likhein ya batayein kya change karna hai.",
    ta: "தெளிவான உறுதிப்படுத்தல் கிடைக்கவில்லை. தொடர \"ஆம், சரி\" என அனுப்பவும் அல்லது மாற்ற வேண்டியதை குறிப்பிடவும்.",
  },
  tmsPendingOrReview: {
    en: "We are still verifying your update with our delivery system and cannot confirm it yet. Our operations team has been notified to complete it safely.",
    hi: "हम अभी आपके अपडेट की पुष्टि डिलीवरी सिस्टम से कर रहे हैं। हमारी ऑपरेशंस टीम को इसकी सूचना दे दी गई है।",
    hinglish: "Hum abhi aapke update ko delivery system se verify kar rahe hain aur confirm nahi kar sakte. Hamari ops team ko notify kar diya gaya hai.",
    ta: "உங்கள் புதுப்பிப்பை எங்கள் டெலிவரி அமைப்பில் இன்னும் சரிபார்த்து வருகிறோம். செயல்பாட்டுக் குழுவுக்கு தகவல் தெரிவிக்கப்பட்டுள்ளது.",
  },
  reminder: {
    en: "Friendly reminder: please reply so we can reschedule or resolve your failed COD delivery before it is returned.",
    hi: "अनुस्मारक: कृपया जवाब दें ताकि ऑर्डर वापस जाने से पहले हम आपकी डिलीवरी शेड्यूल या हल कर सकें।",
    hinglish: "Reminder: kripya reply karein taki order return hone se pehle hum aapki delivery resolve kar sakein.",
    ta: "நினைவூட்டல்: ஆர்டர் திரும்புவதற்கு முன் உங்கள் டெலிவரியை சரிசெய்ய தயவுசெய்து பதிலளிக்கவும்.",
  },
  askReattemptDetails: (suggestedDates: string[]): Record<LanguageCode, string> => {
    const opts = suggestedDates.join(", ");
    return {
      en: `Please share your preferred delivery date (${opts}) and slot (morning, afternoon, or evening).`,
      hi: `कृपया पसंदीदा तारीख (${opts}) और समय (सुबह, दोपहर या शाम) बताएं।`,
      hinglish: `Kripya apni preferred date (${opts}) aur slot (subah, dopahar, ya shaam) batayein.`,
      ta: `தயவுசெய்து விருப்பமான தேதி (${opts}) மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) தெரிவிக்கவும்.`,
    };
  },
} as const;
