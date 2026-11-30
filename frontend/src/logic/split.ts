import { parseAmount } from "./money";
import { norm } from "./autocomplete";

export type SplitMode = "equal" | "exact";
export interface SplitPerson { name: string; amount: string; id?: string /* existing expected item */ }
export interface SplitResult { shares: number[]; mine: number; error: string | null }

/**
 * Work out what each person owes for an expense of `total` paise.
 * Equal: everyone (and me, if included) pays the same; any leftover paise stay with me, or with the first people when I'm not included.
 * Exact: each person's typed amount; whatever is left is my share.
 */
/** Names that mean the person paying. They are never added as someone who owes money; "Include me" covers them. */
export const isMe = (name: string) => /^(me|myself|self|you|i|mine|my share)$/i.test(name.trim());

export function computeSplit(total: number | null, people: SplitPerson[], mode: SplitMode, includeMe: boolean): SplitResult {
  const n = people.length;
  if (!n) return { shares: [], mine: total ?? 0, error: "Add at least one person." };
  if (!total) return { shares: people.map(() => 0), mine: 0, error: "Enter the amount first. A split needs the amount in rupees." };
  const seen = new Set<string>();
  for (const p of people) {
    const k = norm(p.name);
    if (!k) return { shares: [], mine: 0, error: "Every person needs a name." };
    if (isMe(p.name)) return { shares: [], mine: 0, error: "You're already part of the split. Use “Include me” instead of adding yourself." };
    if (seen.has(k)) return { shares: [], mine: 0, error: `${p.name} is in the split twice.` };
    seen.add(k);
  }
  if (mode === "equal") {
    const parts = n + (includeMe ? 1 : 0);
    const base = Math.floor(total / parts);
    if (base < 1) return { shares: people.map(() => 0), mine: 0, error: "The amount is too small to split." };
    if (includeMe) return { shares: people.map(() => base), mine: total - base * n, error: null };
    const extra = total - base * n;
    return { shares: people.map((_, i) => base + (i < extra ? 1 : 0)), mine: 0, error: null };
  }
  const shares: number[] = [];
  for (const p of people) {
    const v = p.amount.trim() ? parseAmount(p.amount) : null;
    if (!v) return { shares: people.map((q) => parseAmount(q.amount) ?? 0), mine: 0, error: `Enter ${p.name}'s amount.` };
    shares.push(v);
  }
  const sum = shares.reduce((a, b) => a + b, 0);
  if (sum > total) return { shares, mine: total - sum, error: "The people's amounts add up to more than the expense." };
  return { shares, mine: total - sum, error: null };
}

/** Check settlement amounts chosen on an entry: each within what is still open, all together within the entry. */
export function checkAllocation(entryPaise: number | null, alloc: { amount: number; open: number; who: string }[]): string | null {
  for (const a of alloc) {
    if (a.amount < 0) return "Amounts can't be negative.";
    if (a.amount > a.open) return `That's more than the ${a.who} item still has open.`;
  }
  const sum = alloc.reduce((s, a) => s + a.amount, 0);
  if (sum > 0 && !entryPaise) return "Enter the amount first.";
  if (entryPaise != null && sum > entryPaise) return "The amounts settled add up to more than this entry.";
  return null;
}
