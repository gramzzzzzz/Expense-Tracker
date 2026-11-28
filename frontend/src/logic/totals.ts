import type { Category, Entry } from "../data/db";

/** An entry counts once it has everything the sheet needs and is not deleted. */
export const live = (e: Entry) => !e.deletedAt && !!e.date && !!e.type && e.amountPaise > 0 && !!e.accountId;

export interface Totals { spent: number; received: number; transfers: number; investments: number }

/** Sheet definition (E7): Spent = Outgoing, Received = Incoming, transfers counted in neither. */
export function totals(entries: Entry[], cats: Map<string, Category>): Totals {
  const t: Totals = { spent: 0, received: 0, transfers: 0, investments: 0 };
  for (const e of entries) {
    if (!live(e)) continue;
    if (e.type === "Outgoing") {
      t.spent += e.amountPaise;
      const c = e.categoryId ? cats.get(e.categoryId) : undefined;
      if (c?.countsAs === "investment") t.investments += e.amountPaise;
    } else if (e.type === "Incoming") t.received += e.amountPaise;
    else t.transfers += e.amountPaise;
  }
  return t;
}

export function byCategory(entries: Entry[]): [string | null, number][] {
  const m = new Map<string | null, number>();
  for (const e of entries) {
    if (!live(e) || e.type !== "Outgoing") continue;
    const k = e.categoryId ?? null;
    m.set(k, (m.get(k) ?? 0) + e.amountPaise);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
