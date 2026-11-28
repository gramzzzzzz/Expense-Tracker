// Foreign currency amounts (design doc 4.9). Totals always use the INR amount (amountPaise).
export const COMMON = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "THB", "JPY", "LKR", "NPR", "MYR", "AUD"];

export function digits(cur: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: cur }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}
export function symbol(cur: string): string {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: cur, currencyDisplay: "narrowSymbol" })
      .formatToParts(0).find((p) => p.type === "currency")?.value ?? cur;
  } catch {
    return cur;
  }
}
/** "12.40" in USD -> 1240 minor units; null when not a positive amount. */
export function toMinor(text: string, cur: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  const d = digits(cur);
  const re = d ? new RegExp(`^\\d+(\\.\\d{0,${d}})?$`) : /^\d+$/;
  if (!re.test(t)) return null;
  const [r, f = ""] = t.split(".");
  const v = Number(r) * 10 ** d + Number((f + "000").slice(0, d) || 0);
  return v > 0 && Number.isSafeInteger(v) ? v : null;
}
export const fromMinor = (m: number, cur: string) => (m / 10 ** digits(cur)).toFixed(digits(cur));
export function formatMoney(minor: number, cur: string): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: cur }).format(minor / 10 ** digits(cur));
}
/** INR paise for an amount in minor units at "INR per 1 unit". */
export function toPaise(minor: number, cur: string, rate: string): number {
  return Math.round((minor / 10 ** digits(cur)) * Number(rate) * 100);
}
