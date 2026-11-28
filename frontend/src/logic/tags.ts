import type { Tag } from "../data/db";

export const liveTag = (t: Tag) => !!t.name && !t.deletedAt;
/** A tag applies to new entries when switched on, or when "dates" mode covers the entry's date. */
export function isActiveFor(t: Tag, date: string): boolean {
  if (!liveTag(t) || t.archived) return false;
  if (t.activeMode === "on") return true;
  if (t.activeMode === "dates") return !!t.startDate && date >= t.startDate && (!t.endDate || date <= t.endDate);
  return false;
}
export const TAG_COLORS = ["#0f766e", "#4b45d6", "#c026d3", "#ea580c", "#2563eb", "#16a34a", "#db2777", "#a16207", "#0891b2", "#64748b"];
export const TAG_EMOJI: Record<string, string> = { trip: "⛰", event: "🎉", project: "🛠", other: "🏷" };
