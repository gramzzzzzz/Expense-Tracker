import { describe, expect, it, beforeEach } from "vitest";
import * as hlc from "../src/sync/hlc";
import { inr, inrShort, parseAmount } from "../src/logic/money";
import { buildIndex, ghost, matchClass, suggest } from "../src/logic/autocomplete";
import { totals } from "../src/logic/totals";
import type { Category, Entry } from "../src/data/db";

describe("hlc", () => {
  beforeEach(() => hlc._reset());
  it("is monotonic even if the wall clock goes backwards", () => {
    const a = hlc.now("d1", 1000), b = hlc.now("d1", 500), c = hlc.now("d1", 500);
    expect(a < b && b < c).toBe(true);
  });
  it("orders after a received remote stamp", () => {
    hlc.receive(hlc.fmt(9_000, 3, "d2"), 1000);
    expect(hlc.now("d1", 1000) > hlc.fmt(9_000, 3, "d2")).toBe(true);
  });
  it("matches the server format", () => expect(hlc.fmt(1, 2, "d")).toBe("000000000000001-00002-d"));
});

describe("money", () => {
  it("formats Indian grouping", () => {
    expect(inr(12502237)).toBe("₹1,25,022.37");
    expect(inrShort(12502237)).toBe("₹1.25L");
    expect(inrShort(1660000)).toBe("₹16.6k");
  });
  it("parses typed amounts to paise", () => {
    expect(parseAmount("1,250")).toBe(125000);
    expect(parseAmount("₹ 99.5")).toBe(9950);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });
});

const E = (party: string, date: string, extra: Partial<Entry> = {}): Entry =>
  ({ id: party + date, _c: {}, party, date, type: "Outgoing", accountId: "acc-alpha", amountPaise: 100, means: "Gpay", ...extra }) as Entry;

describe("autocomplete (made-up history)", () => {
  const now = new Date("2026-11-27").getTime();
  const entries = [
    ...Array.from({ length: 6 }, (_, i) => E("Corner Fuels", `2026-1${i % 2}-0${i + 1}`, { categoryId: "cat-fuel" })),
    ...Array.from({ length: 3 }, (_, i) => E("Corner Cafe", `2026-08-0${i + 1}`)),
    E("Phone Shop", "2025-07-28"),
    ...Array.from({ length: 16 }, (_, i) => E("Acme Securities", `2026-10-${10 + i}`, { means: "Broker App" })),
    E("Quickmart", "2026-10-27"),
    ...Array.from({ length: 6 }, (_, i) => E("Arjun", `2026-11-2${i}`)),
    E("corner fuels ", "2026-11-05"),
  ];
  const idx = buildIndex(entries, "party", now);
  it("groups spellings case- and space-insensitively", () => {
    expect(idx.find((s) => s.key === "corner fuels")!.uses).toBe(7);
  });
  it('"co" ranks the frequent prefix match first and never fuzzy-matches 2 letters', () => {
    const r = suggest(idx, "co", "Outgoing").map((s) => s.label);
    expect(r.slice(0, 2)).toEqual(["Corner Fuels", "Corner Cafe"]);
    expect(r).not.toContain("Acme Securities");
  });
  it('a prefix match ranks above a "contains" match', () => {
    const r = suggest(idx, "ar").map((s) => s.label);
    expect(r.indexOf("Arjun")).toBeLessThan(r.indexOf("Quickmart"));
  });
  it("fuzzy needs 3+ letters", () => {
    expect(matchClass("cf", "Corner Fuels")).toBe(0);
    expect(matchClass("crf", "Corner Fuels")).toBe(1);
  });
  it("remembers means and category per name, and gives inline completion", () => {
    const s = idx.find((x) => x.key === "corner fuels")!;
    expect(s.ctx.means).toBe("Gpay");
    expect(s.ctx.categoryId).toBe("cat-fuel");
    expect(ghost("Cor", s)).toBe("ner Fuels");
  });
});

describe("totals follow the sheet (E7)", () => {
  const cats = new Map<string, Category>([["cat-inv", { id: "cat-inv", _c: {}, name: "Investments", kind: "spend", countsAs: "investment" } as Category]]);
  it("excludes transfers and splits investments", () => {
    const t = totals([
      E("Acme Securities", "2026-09-01", { amountPaise: 1000, categoryId: "cat-inv" }),
      E("Fuel", "2026-09-02", { amountPaise: 200 }),
      E("Example Corp", "2026-09-03", { type: "Incoming", amountPaise: 5000 }),
      E("Beta Bank", "2026-09-04", { type: "Internal Transfer", amountPaise: 700, toAccountId: "acc-beta" }),
      E("Deleted", "2026-09-05", { amountPaise: 999, deletedAt: "x" }),
    ], cats);
    expect(t).toEqual({ spent: 1200, received: 5000, transfers: 700, investments: 1000 });
  });
});
