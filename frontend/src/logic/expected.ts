import type { Expected, Settlement } from "../data/db";
import { norm } from "./autocomplete";

export type Status = "open" | "partial" | "settled" | "written-off";
export interface ExpView extends Expected { settled: number; remaining: number; status: Status; overdue: boolean }

export function view(items: Expected[], settlements: Settlement[], today: string): ExpView[] {
  const paid = new Map<string, number>();
  settlements.forEach((s) => paid.set(s.expectedId, (paid.get(s.expectedId) ?? 0) + s.amountPaise));
  return items.map((e) => {
    const settled = paid.get(e.id) ?? 0;
    const remaining = Math.max(0, e.amountPaise - settled);
    const status: Status = e.writtenOffAt ? "written-off" : remaining === 0 ? "settled" : settled > 0 ? "partial" : "open";
    const overdue = (status === "open" || status === "partial") && !!e.expectedDate && e.expectedDate < today;
    return { ...e, settled, remaining, status, overdue };
  });
}
export const isOpen = (e: ExpView) => e.status === "open" || e.status === "partial";

/** Open items an Incoming (direction in) or Outgoing (direction out) entry from this party could settle,
 * greedily allocated oldest first up to the entry amount. */
export function proposeSettlement(items: ExpView[], party: string, direction: "in" | "out", amount: number) {
  const key = norm(party);
  const cands = items.filter((e) => isOpen(e) && e.direction === direction && key && norm(e.party) === key)
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  let left = amount;
  return cands.map((e) => {
    const take = Math.min(e.remaining, Math.max(0, left));
    left -= take;
    return { item: e, amount: take };
  }).filter((x) => x.amount > 0);
}

/** Split an amount equally among n people (paise); the first ones absorb the remainder. */
export function splitEqual(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => base + (i < total - base * n ? 1 : 0));
}
