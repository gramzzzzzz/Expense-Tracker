import { describe, expect, it } from "vitest";
import type { Entry, Expected, Settlement, Tag } from "../src/data/db";
import { digits, toMinor, toPaise } from "../src/logic/currency";
import { proposeSettlement, splitEqual, view } from "../src/logic/expected";
import { compute } from "../src/logic/notifications";
import { isActiveFor } from "../src/logic/tags";
import { matches } from "../src/components/Search";

const X = (o: Partial<Expected>): Expected => ({ id: o.id ?? "x", _c: {}, direction: "in", party: "Arjun", amountPaise: 12200, createdAt: "2026-11-01", ...o }) as Expected;
const S = (expectedId: string, amountPaise: number): Settlement => ({ id: expectedId + amountPaise, _c: {}, expectedId, entryId: "e", amountPaise }) as Settlement;

describe("expected money", () => {
  it("derives status, remaining and overdue", () => {
    const v = view([X({ id: "a", expectedDate: "2026-11-20" }), X({ id: "b", amountPaise: 647500 }), X({ id: "c" }), X({ id: "d", writtenOffAt: "t" })],
      [S("b", 323100), S("c", 12200)], "2026-11-27");
    expect(v.map((x) => [x.status, x.remaining, x.overdue])).toEqual([["open", 12200, true], ["partial", 324400, false], ["settled", 0, false], ["written-off", 12200, false]]);
  });
  it("one repayment can settle several items, oldest first", () => {
    const v = view([X({ id: "1", party: "Meera", amountPaise: 18236, createdAt: "1" }), X({ id: "2", party: "meera ", amountPaise: 30000, createdAt: "2" })], [], "2026-11-27");
    expect(proposeSettlement(v, "Meera", "in", 40000).map((p) => [p.item.id, p.amount])).toEqual([["1", 18236], ["2", 21764]]);
    expect(proposeSettlement(v, "Meera", "out", 40000)).toEqual([]);
  });
  it("splits ₹911.80 between 5 people to the paisa", () => {
    const s = splitEqual(91180, 5);
    expect(s).toEqual([18236, 18236, 18236, 18236, 18236]);
    expect(splitEqual(100, 3)).toEqual([34, 33, 33]);
  });
});

describe("currency", () => {
  it("handles minor units per currency", () => {
    expect(digits("JPY")).toBe(0);
    expect(toMinor("12.40", "USD")).toBe(1240);
    expect(toMinor("1200", "JPY")).toBe(1200);
    expect(toMinor("12.5", "JPY")).toBeNull();
    expect(toPaise(1240, "USD", "92.68")).toBe(114923);
  });
});

describe("tags", () => {
  const t = (o: Partial<Tag>) => ({ id: "t", _c: {}, name: "Trip", ...o }) as Tag;
  it("applies by mode and dates", () => {
    expect(isActiveFor(t({ activeMode: "on" }), "2026-01-01")).toBe(true);
    expect(isActiveFor(t({ activeMode: "dates", startDate: "2026-11-18", endDate: "2026-12-07" }), "2026-11-20")).toBe(true);
    expect(isActiveFor(t({ activeMode: "dates", startDate: "2026-11-18", endDate: "2026-12-07" }), "2026-12-08")).toBe(false);
    expect(isActiveFor(t({ activeMode: "on", archived: true }), "2026-11-20")).toBe(false);
  });
});

describe("search", () => {
  const e = { id: "1", _c: {}, date: "2026-11-23", type: "Outgoing", party: "Corner Fuels", means: "Gpay", accountId: "a", amountPaise: 121961, breakdown: [{ text: "full tank" }] } as Entry;
  it("words, amounts and tags", () => {
    const ctx = { tagNames: ["Goa trip"], catName: "Fuel & Vehicle" };
    expect(matches(e, "corner >1000", ctx)).toBe(true);
    expect(matches(e, "corner <1000", ctx)).toBe(false);
    expect(matches(e, "#goa tank", ctx)).toBe(true);
    expect(matches(e, "fuel", ctx)).toBe(true);
    expect(matches(e, "#ooty", ctx)).toBe(false);
  });
});

describe("notifications", () => {
  const base = { now: new Date("2026-11-27T10:00:00").getTime(), entries: [] as Entry[], expected: [] as Expected[], settlements: [] as Settlement[],
    tags: [] as Tag[], entryLinks: [], oldestPendingAt: null, pendingCount: 0, failingSince: null, lastSyncAt: null, conflicts: [], backupProblem: null, local: [], prefs: {} };
  it("unsynced fires only past the threshold, and can be switched off", () => {
    const h = 3600_000;
    expect(compute({ ...base, oldestPendingAt: base.now - 23 * h, pendingCount: 3 })).toHaveLength(0);
    expect(compute({ ...base, oldestPendingAt: base.now - 25 * h, pendingCount: 3 })[0].title).toMatch(/3 changes not synced/);
    expect(compute({ ...base, oldestPendingAt: base.now - 25 * h, pendingCount: 3, prefs: { unsynced: { on: false } } })).toHaveLength(0);
  });
  it("overdue repeats weekly with a stable key; due soon; settled items are quiet", () => {
    const n = compute({ ...base, expected: [X({ id: "a", expectedDate: "2026-11-20" }), X({ id: "b", expectedDate: "2026-11-28", party: "Nisha" }), X({ id: "c", expectedDate: "2026-11-01" })],
      settlements: [S("c", 12200)] });
    expect(n.map((x) => x.event).sort()).toEqual(["dueSoon", "overdue"]);
    expect(n.find((x) => x.event === "overdue")!.key).toMatch(/^overdue:a:2026-W48$/);
  });
  it("tag ended with untagged entries", () => {
    const tags = [{ id: "t", _c: {}, name: "Trip", startDate: "2026-11-18", endDate: "2026-11-25" } as Tag];
    const entries = ["1", "2"].map((id) => ({ id, _c: {}, date: "2026-11-20", type: "Outgoing", accountId: "a", amountPaise: 100 }) as Entry);
    const n = compute({ ...base, tags, entries, entryLinks: [{ id: "1:t", _c: {}, entryId: "1", tagId: "t", present: true }] });
    expect(n[0].body).toMatch(/1 entry/);
  });
});
