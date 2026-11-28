// In-app notifications (design doc 4.10). Computed on the device from local data, so they work offline.
// Each has a stable key; read/cleared state is synced (notifState), so clearing on one device clears it everywhere.
import type { Entry, Expected, Link, Settlement, Tag } from "../data/db";
import { isoDate } from "./dates";
import { isOpen, view } from "./expected";
import { inr } from "./money";
import { live } from "./totals";

export type EventId = "unsynced" | "unreachable" | "dueSoon" | "overdue" | "undated" | "tagStart" | "tagEnded"
  | "conflict" | "rateNeeded" | "backupProblem" | "restoreDone" | "breakdown";
export interface EventDef { id: EventId; label: string; on: boolean; threshold?: number; unit?: string; choices?: number[] }
export const EVENTS: EventDef[] = [
  { id: "unsynced", label: "Not synced for a while", on: true, threshold: 24, unit: "hours", choices: [6, 24, 72, 168] },
  { id: "unreachable", label: "Server unreachable", on: true, threshold: 72, unit: "hours", choices: [24, 72, 168] },
  { id: "dueSoon", label: "Expected money due soon", on: true, threshold: 1, unit: "days before", choices: [0, 1, 3, 7] },
  { id: "overdue", label: "Expected money overdue (weekly)", on: true },
  { id: "undated", label: "Expected money without a date (monthly)", on: true, threshold: 30, unit: "days open", choices: [14, 30, 60] },
  { id: "tagStart", label: "Tag starting", on: true },
  { id: "tagEnded", label: "Tag ended with untagged entries", on: true },
  { id: "conflict", label: "Edit replaced during sync", on: true },
  { id: "rateNeeded", label: "Exchange rate needed", on: true },
  { id: "backupProblem", label: "Backup file problem", on: true },
  { id: "restoreDone", label: "Restore finished", on: true },
  { id: "breakdown", label: "Breakdown doesn't add up (more than ₹1)", on: false },
];
export type Prefs = Partial<Record<EventId, { on: boolean; threshold?: number }>>;
export const pref = (p: Prefs, id: EventId) => ({ ...EVENTS.find((e) => e.id === id)!, ...(p[id] ?? {}) });

export interface Notification { key: string; event: EventId; icon: string; tone: "" | "late" | "warn" | "ok"; title: string; body: string; at: number;
  action?: { label: string; kind: "sync" | "expected" | "tag" | "entry" | "conflicts" | "backup"; id?: string } }

export interface Inputs {
  now: number; entries: Entry[]; expected: Expected[]; settlements: Settlement[]; tags: Tag[]; entryLinks: Link[];
  oldestPendingAt: number | null; pendingCount: number; failingSince: number | null; lastSyncAt: number | null;
  conflicts: { id: number; field: string; entityId: string; replacedValue: unknown; keptValue: unknown; createdAt: string }[];
  backupProblem: string | null; local: Notification[]; prefs: Prefs;
}

const week = (d: Date) => {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${Math.ceil(((t.getTime() - y.getTime()) / 864e5 + 1) / 7)}`;
};
const ago = (h: number) => (h < 48 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`);

export function compute(i: Inputs): Notification[] {
  const out: Notification[] = [];
  const on = (id: EventId) => pref(i.prefs, id).on;
  const thr = (id: EventId) => pref(i.prefs, id).threshold ?? 0;
  const today = isoDate(new Date(i.now));
  const H = 3600_000;
  if (on("unsynced") && i.oldestPendingAt && i.now - i.oldestPendingAt > thr("unsynced") * H)
    out.push({ key: "unsynced", event: "unsynced", icon: "☁", tone: "warn", at: i.now,
      title: `${i.pendingCount} change${i.pendingCount > 1 ? "s" : ""} not synced for ${ago((i.now - i.oldestPendingAt) / H)}`,
      body: "They are safe on this device. Sync when you can reach the server, and keep the backup file up to date.", action: { label: "Sync now", kind: "sync" } });
  if (on("unreachable") && i.failingSince && i.now - i.failingSince > thr("unreachable") * H)
    out.push({ key: "unreachable", event: "unreachable", icon: "⚠", tone: "warn", at: i.failingSince,
      title: `Server unreachable for ${ago((i.now - i.failingSince) / H)}`,
      body: i.lastSyncAt ? `Last successful sync ${new Date(i.lastSyncAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Retrying automatically.` : "Retrying automatically.",
      action: { label: "Sync now", kind: "sync" } });
  const exp = view(i.expected, i.settlements, today).filter(isOpen);
  for (const e of exp) {
    const who = e.direction === "in" ? `${e.party} was due to pay ${inr(e.remaining)}` : `You were due to pay ${e.party} ${inr(e.remaining)}`;
    if (e.expectedDate && e.overdue && on("overdue"))
      out.push({ key: `overdue:${e.id}:${week(new Date(i.now))}`, event: "overdue", icon: "⏰", tone: "late", at: i.now,
        title: `${who} on ${new Date(e.expectedDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, body: e.comments || "Expected money",
        action: { label: e.direction === "in" ? "Mark received" : "Mark paid", kind: "expected", id: e.id } });
    else if (e.expectedDate && on("dueSoon")) {
      const days = (new Date(e.expectedDate).getTime() - new Date(today).getTime()) / 864e5;
      if (days >= 0 && days <= thr("dueSoon"))
        out.push({ key: `due:${e.id}:${e.expectedDate}`, event: "dueSoon", icon: "📅", tone: "", at: i.now,
          title: `${e.party} · ${inr(e.remaining)} ${e.direction === "in" ? "expected" : "to pay"} ${days === 0 ? "today" : `by ${new Date(e.expectedDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}`,
          body: e.comments || "", action: { label: "Open", kind: "expected", id: e.id } });
    } else if (!e.expectedDate && on("undated") && e.createdAt && i.now - new Date(e.createdAt).getTime() > thr("undated") * 864e5)
      out.push({ key: `undated:${e.id}:${today.slice(0, 7)}`, event: "undated", icon: "⏳", tone: "", at: i.now,
        title: `Still waiting: ${e.party} · ${inr(e.remaining)}`, body: `${e.comments ? e.comments + " · " : ""}no expected date set`, action: { label: "Open", kind: "expected", id: e.id } });
  }
  for (const t of i.tags) {
    if (!t.name || t.deletedAt || t.archived) continue;
    if (on("tagStart") && t.activeMode === "dates" && t.startDate === today)
      out.push({ key: `tagstart:${t.id}:${t.startDate}`, event: "tagStart", icon: t.emoji ?? "🏷", tone: "", at: i.now,
        title: `${t.name} starts today`, body: "New entries will get this tag until it ends.", action: { label: "Open", kind: "tag", id: t.id } });
    if (on("tagEnded") && t.startDate && t.endDate && t.endDate < today) {
      const tagged = new Set(i.entryLinks.filter((l) => l.present && l.tagId === t.id).map((l) => l.entryId));
      const missing = i.entries.filter((e) => live(e) && e.date >= t.startDate! && e.date <= t.endDate! && !tagged.has(e.id)).length;
      if (missing && tagged.size)
        out.push({ key: `tagend:${t.id}:${t.endDate}:${missing}`, event: "tagEnded", icon: t.emoji ?? "🏷", tone: "", at: i.now,
          title: `${t.name} ended on ${new Date(t.endDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`,
          body: `${missing} entr${missing === 1 ? "y" : "ies"} from those dates ${missing === 1 ? "has" : "have"} no tag. Review?`, action: { label: "Review", kind: "tag", id: t.id } });
    }
  }
  if (on("conflict")) for (const c of i.conflicts)
    out.push({ key: `conflict:${c.id}`, event: "conflict", icon: "⇄", tone: "", at: new Date(c.createdAt).getTime() || i.now,
      title: "An edit was replaced during sync", body: `${c.field}: kept “${String(c.keptValue ?? "")}”, replaced “${String(c.replacedValue ?? "")}”.`,
      action: { label: "Review", kind: "conflicts", id: String(c.id) } });
  if (on("rateNeeded")) for (const e of i.entries)
    if (!e.deletedAt && e.currency && e.currency !== "INR" && !e.amountPaise)
      out.push({ key: `rate:${e.id}`, event: "rateNeeded", icon: "₹", tone: "warn", at: i.now, title: `Exchange rate needed: ${e.party || "entry"} on ${e.date}`,
        body: "It isn't counted in totals until it has a rate. It's fetched automatically when online, or type it.", action: { label: "Add rate", kind: "entry", id: e.id } });
  if (on("backupProblem") && i.backupProblem)
    out.push({ key: "backup", event: "backupProblem", icon: "🗂", tone: "warn", at: i.now, title: "Backup file could not be written", body: i.backupProblem, action: { label: "Fix", kind: "backup" } });
  if (on("breakdown")) for (const e of i.entries) {
    const lines = (e.breakdown ?? []).filter((b) => b.amountPaise != null);
    if (!live(e) || !lines.length) continue;
    const d = e.amountPaise - lines.reduce((s, b) => s + (b.amountPaise ?? 0), 0);
    if (Math.abs(d) > 100) out.push({ key: `bd:${e.id}:${d}`, event: "breakdown", icon: "∑", tone: "", at: i.now, title: `Breakdown of ${e.party} doesn't add up`,
      body: `${inr(Math.abs(d))} ${d > 0 ? "unallocated" : "over"}`, action: { label: "Open", kind: "entry", id: e.id } });
  }
  for (const n of i.local) if (on(n.event)) out.push(n);
  return out.sort((a, b) => b.at - a.at);
}
