import { describe, expect, it } from "vitest";
import { checkAllocation, computeSplit, isMe } from "../src/logic/split";

const P = (...names: string[]) => names.map((name) => ({ name, amount: "" }));
describe("computeSplit", () => {
  it("equal with me: leftover paise stay with me, shares sum to the total", () => {
    const r = computeSplit(100000, P("Meera", "Kabir"), "equal", true);
    expect(r.error).toBeNull();
    expect(r.shares).toEqual([33333, 33333]);
    expect(r.mine).toBe(33334);
  });
  it("equal without me: the whole amount is shared by the people", () => {
    const r = computeSplit(1000, P("A", "B", "C"), "equal", false);
    expect(r.shares).toEqual([334, 333, 333]);
    expect(r.mine).toBe(0);
  });
  it("exact amounts: my share is what's left", () => {
    const r = computeSplit(150000, [{ name: "A", amount: "400" }, { name: "B", amount: "650.50" }], "exact", true);
    expect(r.shares).toEqual([40000, 65050]);
    expect(r.mine).toBe(44950);
  });
  it("exact amounts over the total, missing amount, duplicates, no amount", () => {
    expect(computeSplit(10000, [{ name: "A", amount: "80" }, { name: "B", amount: "30" }], "exact", true).error).toMatch(/more than/);
    expect(computeSplit(10000, [{ name: "A", amount: "" }], "exact", true).error).toMatch(/A's amount/);
    expect(computeSplit(10000, P("Meera", " meera "), "equal", true).error).toMatch(/twice/);
    expect(computeSplit(null, P("A"), "equal", true).error).toMatch(/amount first/);
    expect(computeSplit(10000, [], "equal", true).error).toMatch(/at least one/);
  });
});
describe("me is never a person in the split", () => {
  it("rejects me/you/myself as names", () => {
    for (const n of ["Me", "me ", "You", "myself", "I"]) expect(computeSplit(1000, [{ name: n, amount: "" }], "equal", true).error).toMatch(/Include me/);
    expect(isMe("Meera")).toBe(false);
    expect(isMe("Iyer")).toBe(false);
  });
});
describe("checkAllocation", () => {
  it("rejects more than open, more than the entry, accepts partial", () => {
    expect(checkAllocation(500, [{ amount: 600, open: 550, who: "Meera" }])).toMatch(/Meera/);
    expect(checkAllocation(500, [{ amount: 300, open: 300, who: "A" }, { amount: 300, open: 300, who: "B" }])).toMatch(/more than this entry/);
    expect(checkAllocation(500, [{ amount: 200, open: 300, who: "A" }, { amount: 300, open: 300, who: "B" }])).toBeNull();
  });
});
