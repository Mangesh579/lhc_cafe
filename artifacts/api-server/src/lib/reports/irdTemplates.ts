// Build 17: IRD's upload templates as saved in docs/ird/source (public copies, DRAFT until the owner compares them with the
// Taxpayer Portal download). Kept apart from irdUpload.ts so irdUpload.test.ts can check them without a database.
export const UPLOAD_DRAFT = true; // set false once the owner's portal download matches docs/ird/source (irdUpload.test.ts)
export const UPLOAD_DRAFT_NOTE = "DRAFT: IRD's template not yet checked against the Taxpayer Portal copy. Do not upload this file.";
export const MIXED_ITEMS = "विविध सामान"; // an invoice of more than one item (owner's rule)

export const TAXPAYER = (pan: string, name: string, year: string, period: string) =>
  `करदाता दर्ता नं (PAN) : ${pan}        करदाताको नाम: ${name}         साल    ${year}      कर अवधि: ${period}`;
// "Nepali SB" exactly as the template has it: row -> the text of each column A to O, and its merged ranges
export const SB_SHEET = "Nepali SB";
export const SB_COLS = 15;
export const SB_HEAD: Record<number, string[]> = {
  1: Array(15).fill("बिक्री खाता"),
  2: Array(15).fill("(नियम २३ को उपनियम (१) को खण्ड  (ज) संग सम्बन्धित ) "),
  5: [...Array(7).fill("बीजक"), "जम्मा बिक्री / निकासी (रु)", "स्थानीय कर छुटको बिक्री  मूल्य (रु)", "करयोग्य बिक्री", "करयोग्य बिक्री", ...Array(4).fill("निकासी")],
  6: ["मिति", "बीजक नम्बर", "खरिदकर्ताको नाम", "खरिदकर्ताको स्थायी लेखा नम्बर", "वस्तु वा सेवाको नाम", "वस्तु वा सेवाको परिमाण",
    "वस्तु वा सेवाको परिमाण मापन गर्ने इकाइ", "जम्मा बिक्री / निकासी (रु)", "स्थानीय कर छुटको बिक्री  मूल्य (रु)", "मूल्य (रु)", "कर (रु)",
    "निकासी गरेको वस्तु वा सेवाको मूल्य (रु)", "निकासी गरेको देश", "निकासी प्रज्ञापनपत्र नम्बर", "निकासी प्रज्ञापनपत्र मिति"],
};
export const SB_MERGES = ["A1:O1", "A2:O2", "A3:O3", "A4:O4", "A5:G5", "H5:H6", "I5:I6", "J5:K5", "L5:O5"];
export const TAXPAYER_LABELS = ["करदाता दर्ता नं (PAN) :", "करदाताको नाम:", "साल", "कर अवधि:"];
// "Nepali PB" (खरिद खाता, Rule 23(1)(chha)), docs/ird/source/ird-purchase-book-template-DRAFT.xlsx
export const PB_SHEET = "Nepali PB";
export const PB_COLS = 16;
export const PB_HEAD: Record<number, string[]> = {
  1: Array(16).fill("खरिद खाता"),
  2: Array(16).fill("(नियम २३ को उपनियम (१) को खण्ड  (छ) संग सम्बन्धित ) "),
  5: [...Array(8).fill("बीजक / प्रज्ञापनपत्र नम्बर"), "जम्मा खरिद मूल्य (रु)", "कर छुट हुने वस्तु वा सेवाको खरिद / पैठारी मूल्य (रु)",
    "करयोग्य खरिद (पूंजीगत बाहेक)", "करयोग्य खरिद (पूंजीगत बाहेक)", "करयोग्य पैठारी (पूंजीगत बाहेक)", "करयोग्य पैठारी (पूंजीगत बाहेक)",
    "पूंजीगत करयोग्य खरिद / पैठारी ", "पूंजीगत करयोग्य खरिद / पैठारी "],
  6: ["मिति", "बीजक नं.", "प्रज्ञापनपत्र नं.", "आपूर्तिकर्ताको नाम", "आपूर्तिकर्ताको स्थायी लेखा नम्बर", "खरिद/पैठारी गरिएका वस्तु वा सेवाको विवरण",
    "खरिद/पैठारी गरिएका वस्तु वा सेवाको परिमाण", "खरिद/पैठारी गरिएका वस्तु वा सेवा मापन गर्ने इकाइ", "जम्मा खरिद मूल्य (रु)",
    "कर छुट हुने वस्तु वा सेवाको खरिद / पैठारी मूल्य (रु)", "मूल्य (रु)", "कर (रु)", "मूल्य (रु)", "कर (रु)", " मूल्य (रु)", "कर (रु)"],
};
export const PB_MERGES = ["A1:P1", "A2:P2", "A3:P3", "A4:P4", "A5:H5", "I5:I6", "J5:J6", "K5:L5", "M5:N5", "O5:P5"];
