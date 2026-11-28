// Amounts are integer paise everywhere (E6). Formatting uses Indian grouping.
const full = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function inr(paise: number): string {
  const sign = paise < 0 ? "−" : "";
  return `${sign}₹${full.format(Math.abs(paise) / 100)}`;
}

/** Compact form for small tiles: ₹1.25L, ₹16.6k, ₹799. */
export function inrShort(paise: number): string {
  const r = Math.abs(paise) / 100;
  const sign = paise < 0 ? "−" : "";
  if (r >= 1e7) return `${sign}₹${(r / 1e7).toFixed(2)}Cr`;
  if (r >= 1e5) return `${sign}₹${(r / 1e5).toFixed(2)}L`;
  if (r >= 1e3) return `${sign}₹${(r / 1e3).toFixed(1)}k`;
  return `${sign}₹${Math.round(r).toLocaleString("en-IN")}`;
}

/** Parse what the user typed ("1,250.5", "₹ 99") into paise; null when not a positive amount. */
export function parseAmount(text: string): number | null {
  const t = text.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const [r, p = ""] = t.split(".");
  const v = Number(r) * 100 + Number((p + "00").slice(0, 2));
  return v > 0 && Number.isSafeInteger(v) ? v : null;
}

export const paiseToInput = (p: number) => (p / 100).toFixed(2).replace(/\.00$/, "");
