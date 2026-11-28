import { db, type Rate } from "../data/db";

/** Rate for (date, currency): device cache first, then the server (which fetches once and caches forever).
 * Returns null offline / when none is available. Never called for INR. */
export async function getRate(date: string, currency: string): Promise<Rate | null> {
  const hit = await db.rate.get([date, currency]);
  if (hit) return hit;
  try {
    const r = await fetch(`/api/fx?date=${date}&currency=${currency}`, { credentials: "same-origin" });
    if (!r.ok) return null;
    const j = await r.json();
    const rate: Rate = { date, currency, rate: j.rate, source: j.source };
    await db.rate.put(rate);
    return rate;
  } catch {
    return null;
  }
}
/** Most recent cached rate for a currency (any date): used offline, marked "approx.". */
export async function lastRate(currency: string): Promise<Rate | null> {
  const all = await db.rate.where("currency").equals(currency).toArray();
  return all.sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;
}
