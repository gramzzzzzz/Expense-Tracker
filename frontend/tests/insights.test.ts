import { describe, expect, it } from "vitest";
import type { Category, Entry } from "../src/data/db";
import { drillEntries, groupOf, NONE, sumIn, summarize } from "../src/logic/insights";

const cat = (id: string, kind: "spend" | "income", extra: Partial<Category> = {}): Category =>
  ({ id, _c: {}, name: id, kind, countsAs: "everyday", ...extra } as Category);
const C = new Map<string, Category>([
  ["food", cat("food", "spend")], ["travel", cat("travel", "spend")],
  ["inv", cat("inv", "spend", { countsAs: "investment" })],
  ["oldinv", cat("oldinv", "spend", { countsAs: "investment", archived: true })],
  ["salary", cat("salary", "income")], ["refund", cat("refund", "income")],
  ["gone", cat("gone", "spend", { deletedAt: "2026-01-01T00:00:00Z" })],
]);
let n = 0;
const E = (date: string, type: Entry["type"], rupees: number, categoryId: string | null = null, extra: Partial<Entry> = {}): Entry =>
  ({ id: `e${n++}`, _c: {}, date, type, amountPaise: rupees * 100, accountId: "a", categoryId, ...extra } as Entry);

const entries = [
  E("2026-09-03", "Outgoing", 500, "food"),
  E("2026-09-10", "Outgoing", 1500, "travel"),
  E("2026-09-15", "Incoming", 90000, "salary"),
  E("2026-10-01", "Outgoing", 10000, "inv"),
  E("2026-10-02", "Outgoing", 2000, "oldinv"),       // archived investment category: still an investment
  E("2026-10-05", "Outgoing", 300),                  // no category
  E("2026-10-06", "Outgoing", 200, "gone"),          // deleted category -> No category
  E("2026-10-20", "Incoming", 100000, "salary"),     // the biggest month for money received
  E("2026-11-02", "Incoming", 700),                  // uncategorised income
  E("2026-11-03", "Incoming", 450, "food"),          // a refund filed under a spending category: still received
  E("2026-11-04", "Outgoing", 4000, "food"),         // biggest month for expenses is Nov
  E("2026-11-05", "Internal Transfer", 99999),       // transfers never count
  E("2026-11-06", "Outgoing", 50, "food", { deletedAt: "2026-11-07T00:00:00Z" }), // deleted entry
  E("2026-08-31", "Outgoing", 777, "food"),          // the month before the range
  E("2026-12-01", "Outgoing", 1, "food"),            // after the range
];
const range = { from: "2026-09-01", to: "2026-11-30" };

describe("insights summary", () => {
  const s = summarize(entries, C, range, "2026-11");
  it("totals by group; transfers and deleted entries never count", () => {
    expect(s.tot).toEqual({ expense: (500 + 1500 + 300 + 200 + 4000) * 100, invest: 12000 * 100, received: (90000 + 100000 + 700 + 450) * 100 });
  });
  it("biggest month for money received is October (it was wrongly the biggest spending month)", () => {
    expect(s.topReceived).toEqual(["2026-10", 100000 * 100]);
    expect(s.topSpent).toEqual(["2026-11", 4000 * 100]);
  });
  it("each table adds up to its tile, including no-category, deleted-category and cross-kind entries", () => {
    for (const [g, t] of [["expense", s.tot.expense], ["investment", s.tot.invest], ["income", s.tot.received]] as const)
      expect([...s.by[g].values()].reduce((a, mm) => a + sumIn(mm, s.months), 0)).toBe(t);
    expect(sumIn(s.by.income.get(NONE), s.months)).toBe(70000);
    expect(sumIn(s.by.income.get("food"), s.months)).toBe(45000);
    expect(sumIn(s.by.expense.get(NONE), s.months)).toBe(50000);
    expect(sumIn(s.by.investment.get("oldinv"), s.months)).toBe(200000);
  });
  it("averages: per month over elapsed months; this month compared with the finished months only", () => {
    expect(s.months).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(s.avg).toBeCloseTo(((2000 + 500 + 4000) * 100) / 3);
    expect(s.avgDone).toBeCloseTo(((2000 + 500) * 100) / 2);
    expect(s.cur).toBe(400000);
    expect(s.prev).toBe(50000);
    expect(s.days).toBe(91);
  });
  it("keeps the month before the range so a picked first month can show its change", () => {
    expect(s.by.expense.get("food")!.get("2026-08")).toBe(77700);
    expect(sumIn(s.by.expense.get("food"), s.months)).toBe(450000); // but it never counts in the range
  });
  it("a picked month narrows a row to that month", () => {
    expect(sumIn(s.by.expense.get("food"), s.months, "2026-11")).toBe(400000);
  });
  it("months with no money give no top month; future months in range are not 'elapsed'", () => {
    const empty = summarize([], C, range, "2026-11");
    expect(empty.topReceived).toBeNull();
    const fut = summarize(entries, C, { from: "2026-10-01", to: "2027-01-31" }, "2026-11");
    expect(fut.elapsed).toBe(2);
  });
});

describe("drill-down", () => {
  it("lists exactly the entries behind a row, newest first", () => {
    const food = drillEntries(entries, C, "expense", "food", range.from, range.to);
    expect(food.map((e) => e.amountPaise / 100)).toEqual([4000, 500]);
    expect(drillEntries(entries, C, "income", "food", range.from, range.to).map((e) => e.amountPaise / 100)).toEqual([450]);
    expect(drillEntries(entries, C, "expense", NONE, range.from, range.to).map((e) => e.amountPaise / 100)).toEqual([200, 300]);
    expect(drillEntries(entries, C, "investment", "inv", "2026-10-01", "2026-10-31")).toHaveLength(1);
  });
  it("the sum of a drill list equals its table row", () => {
    const s = summarize(entries, C, range, "2026-11");
    for (const g of ["expense", "investment", "income"] as const)
      for (const [k, mm] of s.by[g]) expect(drillEntries(entries, C, g, k, range.from, range.to).reduce((a, e) => a + e.amountPaise, 0)).toBe(sumIn(mm, s.months));
  });
  it("groupOf: transfers and deleted entries are in no group", () => {
    expect(groupOf(E("2026-11-01", "Internal Transfer", 5), C)).toBeNull();
    expect(groupOf(E("2026-11-01", "Outgoing", 5, "food", { deletedAt: "x" }), C)).toBeNull();
  });
});
