import { describe, expect, it } from "vitest";
import { buildPartyIndex, suggestParty } from "../src/logic/autocomplete";
import type { Entry, Expected } from "../src/data/db";

const now = new Date("2026-11-27").getTime();
const E = (party: string, date: string, extra: Partial<Entry> = {}): Entry =>
  ({ id: party + date, _c: {}, party, date, type: "Outgoing", accountId: "a", amountPaise: 100, means: "Gpay", ...extra }) as Entry;
const X = (party: string, createdAt: string, extra: Partial<Expected> = {}): Expected =>
  ({ id: "x" + party + createdAt, _c: {}, party, direction: "in", amountPaise: 100, createdAt, ...extra }) as Expected;

describe("shared To/From name list (made-up data)", () => {
  const entries = [E("Corner Cafe", "2026-11-01"), E("Kiran", "2026-10-02", { type: "Incoming", means: "UPI" }), E("Savings", "2026-11-01", { type: "Internal Transfer" })];
  const expected = [X("Meera", "2026-11-20"), X("Kiran", "2026-11-10"), X("Myself", "2026-11-10"), X("Gone", "2026-11-10", { deletedAt: "2026-11-11" })];
  const idx = buildPartyIndex(entries, expected, now);
  const labels = idx.map((s) => s.label);

  it("has names from entries and from expected items", () => expect(labels).toEqual(expect.arrayContaining(["Corner Cafe", "Kiran", "Meera"])));
  it("never suggests me, deleted items or transfer accounts", () => {
    for (const n of ["Myself", "Gone", "Savings"]) expect(labels).not.toContain(n);
  });
  it("one row per name; autofill context comes from entries only", () => {
    const k = idx.filter((s) => s.key === "kiran");
    expect(k).toHaveLength(1);
    expect(k[0].ctx.type).toBe("Incoming");
    expect(k[0].ctx.means).toBe("UPI");
    expect(idx.find((s) => s.key === "meera")!.last).toBeUndefined();
  });
  it("plain string matching: the same text gives the same list", () => {
    expect(suggestParty(idx, "me").map((s) => s.label)).toEqual(["Meera"]);
    expect(suggestParty(idx, "c")[0].label).toBe("Corner Cafe");
  });
  it("grows when something new is added", () => {
    const after = buildPartyIndex(entries, [...expected, X("Zoya", "2026-11-26")], now);
    expect(suggestParty(after, "zo")[0].label).toBe("Zoya");
  });
});
