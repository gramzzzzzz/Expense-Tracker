import Dexie, { type Table } from "dexie";

export type Clocks = Record<string, string>;
export interface Rec {
  id: string;
  _c: Clocks; // field -> hlc of the value we hold
  [k: string]: unknown;
}

export interface Entry extends Rec {
  date: string;
  type: "Outgoing" | "Incoming" | "Internal Transfer";
  party?: string;
  means?: string;
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  amountPaise: number;
  currency?: string;
  amountMinor?: number | null;
  fxRate?: string | null;
  fxSource?: "entry" | "tag" | "daily" | "bank" | "none";
  breakdown?: { text: string; amountPaise?: number }[];
  comments?: string;
  createdAt?: string;
  deletedAt?: string | null;
}
export interface Account extends Rec { name: string; label?: string; color?: string; archived?: boolean; sort?: number; deletedAt?: string | null }
export interface Means extends Rec { name: string; archived?: boolean; sort?: number; deletedAt?: string | null }
export interface Category extends Rec {
  name: string; emoji?: string; color?: string; kind: "spend" | "income";
  countsAs?: "everyday" | "investment"; archived?: boolean; sort?: number; deletedAt?: string | null;
}
export interface MonthNote extends Rec { text?: string }
export interface TagDefaults { currency?: string; means?: string; accountId?: string; categoryId?: string; fixedRate?: string }
export interface Tag extends Rec {
  name: string; emoji?: string; color?: string; kind?: "trip" | "event" | "project" | "other";
  startDate?: string | null; endDate?: string | null; budgetPaise?: number | null; description?: string;
  activeMode?: "off" | "on" | "dates"; archived?: boolean; pinned?: boolean; defaults?: TagDefaults; deletedAt?: string | null;
}
export interface Link extends Rec { entryId?: string; expectedId?: string; tagId: string; present: boolean }
export interface Expected extends Rec {
  direction: "in" | "out"; party: string; amountPaise: number; currency?: string; expectedDate?: string | null;
  comments?: string; sourceEntryId?: string | null; writtenOffAt?: string | null; writeOffReason?: string;
  createdAt?: string; deletedAt?: string | null;
}
export interface Settlement extends Rec { expectedId: string; entryId: string; amountPaise: number; deletedAt?: string | null }
export interface NotifState extends Rec { readAt?: string | null; clearedAt?: string | null }
export interface Setting extends Rec { value: unknown }
export interface Rate { date: string; currency: string; rate: string; source: string }

export interface Op {
  n?: number;
  opId: string;
  entity: string;
  id: string;
  fields: Record<string, [unknown, string]>;
  createdAt: number;
}
export interface Meta { key: string; value: unknown }

export const ENTITY_TABLES = [
  "entry", "tag", "entryTag", "account", "means", "category", "monthNote",
  "expected", "expectedTag", "settlement", "notifState", "setting",
] as const;
export type EntityName = (typeof ENTITY_TABLES)[number];

export class LedgerDB extends Dexie {
  entry!: Table<Entry, string>;
  tag!: Table<Tag, string>;
  entryTag!: Table<Link, string>;
  account!: Table<Account, string>;
  means!: Table<Means, string>;
  category!: Table<Category, string>;
  monthNote!: Table<MonthNote, string>;
  expected!: Table<Expected, string>;
  expectedTag!: Table<Link, string>;
  settlement!: Table<Settlement, string>;
  notifState!: Table<NotifState, string>;
  setting!: Table<Setting, string>;
  rate!: Table<Rate, [string, string]>;
  outbox!: Table<Op, number>;
  meta!: Table<Meta, string>;

  constructor(name = "ledger") {
    super(name);
    this.version(1).stores({
      entry: "id, date, type, party",
      tag: "id, name",
      entryTag: "id, entryId, tagId",
      account: "id",
      means: "id",
      category: "id, kind",
      monthNote: "id",
      expected: "id, party, expectedDate",
      expectedTag: "id, expectedId, tagId",
      settlement: "id, expectedId, entryId",
      notifState: "id",
      setting: "id",
      outbox: "++n, opId, entity, id",
      meta: "key",
    });
    // v2: exchange-rate cache (device-local, not synced)
    this.version(2).stores({ rate: "[date+currency], currency, date" });
  }
}

export let db = new LedgerDB();
export function _useDb(d: LedgerDB) {
  db = d;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const m = await db.meta.get(key);
  return m === undefined ? fallback : (m.value as T);
}
export const setMeta = (key: string, value: unknown) => db.meta.put({ key, value });
