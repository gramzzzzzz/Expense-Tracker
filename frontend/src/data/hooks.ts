import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useSyncExternalStore } from "react";
import { db, type Account, type Category, type Entry, type Means } from "./db";
import { getStatus, subscribe } from "../sync/engine";

const byName = <T extends { sort?: number; name: string }>(a: T, b: T) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name);

export function useAccounts(includeArchived = false): Account[] {
  const all = useLiveQuery(() => db.account.toArray(), [], []);
  return useMemo(() => all.filter((a) => a.name && !a.deletedAt && (includeArchived || !a.archived)).sort(byName), [all, includeArchived]);
}
export function useMeansList(includeArchived = false): Means[] {
  const all = useLiveQuery(() => db.means.toArray(), [], []);
  return useMemo(() => all.filter((a) => a.name && !a.deletedAt && (includeArchived || !a.archived)).sort(byName), [all, includeArchived]);
}
export function useCategories(includeArchived = false): Category[] {
  const all = useLiveQuery(() => db.category.toArray(), [], []);
  return useMemo(() => all.filter((a) => a.name && !a.deletedAt && (includeArchived || !a.archived)).sort(byName), [all, includeArchived]);
}
export function useCategoryMap(): Map<string, Category> {
  const all = useLiveQuery(() => db.category.toArray(), [], []);
  return useMemo(() => new Map(all.map((c) => [c.id, c])), [all]);
}
export function useAccountMap(): Map<string, Account> {
  const all = useLiveQuery(() => db.account.toArray(), [], []);
  return useMemo(() => new Map(all.map((c) => [c.id, c])), [all]);
}
export function useMonthEntries(month: string): Entry[] {
  return useLiveQuery(() => db.entry.where("date").between(`${month}-01`, `${month}-31\uffff`, true, true).toArray(), [month], []);
}
export function useAllEntries(): Entry[] {
  return useLiveQuery(() => db.entry.toArray(), [], []);
}
export function usePendingIds(): Set<string> {
  const ops = useLiveQuery(() => db.outbox.toArray(), [], []);
  return useMemo(() => new Set(ops.filter((o) => o.entity === "entry").map((o) => o.id)), [ops]);
}
export const useSync = () => useSyncExternalStore(subscribe, getStatus);

// ---------- tags / expected ----------
import type { Expected, Link, Settlement, Tag } from "./db";
export function useTags(_unused?: boolean): Tag[] {
  const all = useLiveQuery(() => db.tag.toArray(), [], []);
  return useMemo(() => all.filter((t) => t.name && !t.deletedAt)
    .sort((a, b) => (b.startDate ?? b.createdAt as string ?? "").localeCompare(a.startDate ?? a.createdAt as string ?? "")), [all]);
}
/** ownerId -> tag ids currently present */
export function useLinkMap(kind: "entryTag" | "expectedTag"): Map<string, string[]> {
  const all = useLiveQuery(() => db.table(kind).toArray() as Promise<Link[]>, [kind], []);
  return useMemo(() => {
    const m = new Map<string, string[]>();
    for (const l of all) {
      if (!l.present) continue;
      const owner = (kind === "entryTag" ? l.entryId : l.expectedId) as string;
      m.set(owner, [...(m.get(owner) ?? []), l.tagId]);
    }
    return m;
  }, [all, kind]);
}
export function useExpected(): Expected[] {
  const all = useLiveQuery(() => db.expected.toArray(), [], []);
  return useMemo(() => all.filter((e) => !e.deletedAt && e.party && e.amountPaise > 0), [all]);
}
/** Settlements that count: not deleted themselves, and their payment entry still exists (deleting the entry undoes the payment; Undo brings it back). */
export function useSettlements(): Settlement[] {
  const all = useLiveQuery(async () => {
    const list = await db.settlement.toArray();
    const ids = [...new Set(list.map((s) => s.entryId))];
    const entries = await db.entry.bulkGet(ids);
    const dead = new Set(ids.filter((_, i) => !entries[i] || entries[i]!.deletedAt));
    return list.filter((s) => !dead.has(s.entryId));
  }, [], []);
  return useMemo(() => all.filter((s) => !s.deletedAt && s.amountPaise > 0), [all]);
}
