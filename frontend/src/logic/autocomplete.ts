// Ranking per design doc 4.4: match class, frecency, context boost. Pure and fast (in-memory).
import type { Entry, Expected } from "../data/db";
import { isMe } from "./split";

export const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface Suggestion {
  key: string;
  label: string;
  uses: number;
  /** Latest entry with this name; missing for names only seen in Expected. */
  last?: Entry;
  frecency: number;
  ctx: { means?: string; accountId?: string; categoryId?: string | null; type?: Entry["type"] };
}

const mode = <T,>(xs: T[]) => {
  const c = new Map<T, number>();
  xs.forEach((x) => c.set(x, (c.get(x) ?? 0) + 1));
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};

export function buildIndex(entries: Entry[], field: "party" | "means", now = Date.now()): Suggestion[] {
  const by = new Map<string, { spellings: Map<string, number>; uses: Entry[]; frec: number }>();
  for (const e of entries) {
    if (e.deletedAt) continue;
    const raw = (e[field] ?? "").trim();
    if (!raw) continue;
    const k = norm(raw);
    if (!k) continue;
    const g = by.get(k) ?? { spellings: new Map<string, number>(), uses: [] as Entry[], frec: 0 };
    g.spellings.set(raw, (g.spellings.get(raw) ?? 0) + 1);
    g.uses.push(e);
    const age = Math.max(0, (now - new Date(e.date + "T12:00:00").getTime()) / 864e5);
    g.frec += Math.pow(0.5, age / 60);
    by.set(k, g);
  }
  return [...by.entries()].map(([key, g]) => {
    const uses = [...g.uses].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const recent = uses.slice(0, 10);
    return {
      key,
      label: [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0],
      uses: uses.length,
      last: uses[0],
      frecency: g.frec,
      ctx: {
        means: mode(recent.map((u) => u.means).filter(Boolean) as string[]),
        accountId: mode(recent.map((u) => u.accountId)),
        categoryId: mode(recent.map((u) => u.categoryId ?? null)),
        type: new Set(uses.map((u) => u.type)).size === 1 ? uses[0].type : undefined,
      },
    };
  });
}

/**
 * The one name list behind every To/From box: new entry, split people and the Expected form.
 * Plain string matching over every name in the app (entries and expected items), rebuilt live,
 * so the same text gives the same suggestions everywhere. "Me"/"myself" are never suggested.
 */
export function buildPartyIndex(entries: Entry[], expected: Expected[], now = Date.now()): Suggestion[] {
  const fromExpected = expected.filter((e) => !e.deletedAt && e.party).map((e) => ({ ...e, date: (e.createdAt ?? e.expectedDate ?? "").slice(0, 10) || "2000-01-01", type: "Outgoing" }) as unknown as Entry);
  const idx = buildIndex([...entries.filter((e) => e.type !== "Internal Transfer"), ...fromExpected], "party", now).filter((s) => !isMe(s.label));
  // last-entry details and autofill context come from real entries only
  const real = new Map(buildIndex(entries.filter((e) => e.type !== "Internal Transfer"), "party", now).map((s) => [s.key, s]));
  return idx.map((s) => { const r = real.get(s.key); return { ...s, uses: r?.uses ?? 0, last: r?.last, ctx: r?.ctx ?? {} }; });
}

/** The one call every To/From box uses, so the same text gives the same list. */
export const suggestParty = (index: Suggestion[], q: string) => suggest(index, q);

export function matchClass(q: string, label: string): number {
  const nq = norm(q), nl = norm(label);
  if (!nq) return 1;
  if (nl === nq) return 5;
  if (nl.startsWith(nq)) return 4;
  if (nl.split(" ").some((w) => w.startsWith(nq))) return 3;
  if (nl.includes(nq)) return 2;
  if (nq.length < 3) return 0;
  let i = 0;
  for (const ch of nl) if (ch === nq[i]) i++;
  return i === nq.length ? 1 : 0;
}

export function suggest(index: Suggestion[], q: string, type?: Entry["type"], limit = 5) {
  return index
    .map((s) => ({ s, m: matchClass(q, s.label) }))
    .filter((x) => x.m > 0)
    .map((x) => ({ ...x, score: x.m * 10 + Math.log1p(x.s.frecency) * 3 + (type && x.s.ctx.type === type ? 2 : 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}

/** Inline completion: the rest of the best suggestion when it starts with what was typed. */
export function ghost(q: string, best?: Suggestion) {
  if (!q || !best) return "";
  return best.label.toLowerCase().startsWith(q.toLowerCase()) ? best.label.slice(q.length) : "";
}
