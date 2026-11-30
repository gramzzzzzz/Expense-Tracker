import type { Category, Entry } from "../data/db";
import { shiftMonth } from "./dates";
import { live } from "./totals";

export const NONE = "__none";
export type Group = "expense" | "investment" | "income";
export interface Range { from: string; to: string }
export interface MonthSum { expense: number; invest: number; received: number }

/** Which table an entry belongs to. Decided by the entry's type (and its category's "counts as"), never by the category's kind. */
export function groupOf(e: Entry, cats: Map<string, Category>): Group | null {
  if (!live(e)) return null;
  if (e.type === "Incoming") return "income";
  if (e.type !== "Outgoing") return null; // transfers are neither spending nor income
  const c = e.categoryId ? cats.get(e.categoryId) : undefined;
  return c && !c.deletedAt && c.countsAs === "investment" ? "investment" : "expense";
}
/** The category row an entry is counted under. Missing or deleted categories count as "No category" so totals and tables agree. */
export function catKey(e: Entry, cats: Map<string, Category>): string {
  const c = e.categoryId ? cats.get(e.categoryId) : undefined;
  return c && !c.deletedAt ? c.id : NONE;
}

export function monthsOf(range: Range): string[] {
  const out: string[] = [];
  for (let m = range.from.slice(0, 7); m <= range.to.slice(0, 7) && out.length < 240; m = shiftMonth(m, 1)) out.push(m);
  return out;
}

/**
 * Everything the Insights page shows, from the entries. `cats` must include archived categories.
 * `now` is this month (YYYY-MM).
 */
export function summarize(entries: Entry[], cats: Map<string, Category>, range: Range, now: string) {
  const months = monthsOf(range);
  const per = new Map<string, MonthSum>(months.map((m) => [m, { expense: 0, invest: 0, received: 0 }]));
  // group → category → month → paise, over every month (so "change from the month before" works at the range's edge)
  const by: Record<Group, Map<string, Map<string, number>>> = { expense: new Map(), investment: new Map(), income: new Map() };
  const inRange = (d: string) => d >= range.from && d <= range.to;
  for (const e of entries) {
    const g = groupOf(e, cats);
    if (!g) continue;
    const m = e.date.slice(0, 7);
    const k = catKey(e, cats);
    const mm = by[g].get(k) ?? new Map<string, number>();
    if (inRange(e.date) || m === shiftMonth(range.from.slice(0, 7), -1)) mm.set(m, (mm.get(m) ?? 0) + e.amountPaise);
    by[g].set(k, mm);
    const p = inRange(e.date) ? per.get(m) : undefined;
    if (p) { if (g === "income") p.received += e.amountPaise; else if (g === "investment") p.invest += e.amountPaise; else p.expense += e.amountPaise; }
  }
  const tot = [...per.values()].reduce((a, p) => ({ expense: a.expense + p.expense, invest: a.invest + p.invest, received: a.received + p.received }), { expense: 0, invest: 0, received: 0 });
  const elapsed = months.filter((m) => m <= now);
  const avg = elapsed.length ? elapsed.reduce((a, m) => a + per.get(m)!.expense, 0) / elapsed.length : 0;
  // This month is still running, so compare it with the average of the finished months before it.
  const done = months.filter((m) => m < now);
  const avgDone = done.length ? done.reduce((a, m) => a + per.get(m)!.expense, 0) / done.length : 0;
  const best = (f: (p: MonthSum) => number) => {
    let top: [string, number] | null = null;
    for (const [m, p] of per) if (f(p) > 0 && (!top || f(p) > top[1])) top = [m, f(p)];
    return top;
  };
  const days = Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / 864e5) + 1);
  return {
    months, per, by, tot, avg, avgDone, elapsed: elapsed.length, days,
    cur: per.get(now)?.expense ?? 0,
    prev: per.get(shiftMonth(now, -1))?.expense ?? 0,
    topSpent: best((p) => p.expense), topReceived: best((p) => p.received),
  };
}

/** Sum of a category's month map, limited to the range's months (or one picked month). */
export const sumIn = (mm: Map<string, number> | undefined, months: string[], only?: string | null) =>
  [...(mm?.entries() ?? [])].reduce((a, [m, v]) => a + ((only ? m === only : months.includes(m)) ? v : 0), 0);

/** The entries behind one category row, newest first. */
export function drillEntries(entries: Entry[], cats: Map<string, Category>, group: Group, key: string, from: string, to: string) {
  return entries.filter((e) => e.date >= from && e.date <= to && groupOf(e, cats) === group && catKey(e, cats) === key)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}
