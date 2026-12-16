// Shared with the web app like brand.ts and bsCore.ts: no imports.
// Rupees in words, Nepali grouping (lakh, crore), for the invoice print
const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
const three = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : "", two(n % 100)].filter(Boolean).join(" ");
export function rupeesInWords(amount: number): string {
  const a = Math.abs(Math.round(amount * 100) / 100);
  let rs = Math.floor(a);
  const ps = Math.round((a - rs) * 100);
  const parts: string[] = [];
  const crore = Math.floor(rs / 10000000); rs %= 10000000;
  const lakh = Math.floor(rs / 100000); rs %= 100000;
  const thousand = Math.floor(rs / 1000); rs %= 1000;
  if (crore) parts.push(`${crore >= 100 ? three(crore) : two(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rs) parts.push(three(rs));
  return `Rupees ${parts.join(" ") || "Zero"}${ps ? ` and ${two(ps)} Paisa` : ""} only`;
}
