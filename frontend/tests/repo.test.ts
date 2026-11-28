import { beforeEach, describe, expect, it } from "vitest";
import { LedgerDB, _useDb, db } from "../src/data/db";
import { applyRemote, create, fullStateOps, save } from "../src/data/repo";
import * as hlc from "../src/sync/hlc";

let n = 0;
beforeEach(async () => {
  _useDb(new LedgerDB(`t${n++}`));
  hlc._reset();
});

describe("local repo", () => {
  it("writes the record and one outbox op together (E1)", async () => {
    const id = await create("entry", { date: "2026-11-01", type: "Outgoing", accountId: "acc-alpha", amountPaise: 100 });
    expect((await db.entry.get(id))!.amountPaise).toBe(100);
    const ops = await db.outbox.toArray();
    expect(ops).toHaveLength(1);
    expect(Object.keys(ops[0].fields)).toContain("amountPaise");
  });
  it("an unchanged save is not a change", async () => {
    const id = await create("entry", { date: "2026-11-01", type: "Outgoing", accountId: "acc-alpha", amountPaise: 100 });
    expect(await save("entry", id, { amountPaise: 100, date: "2026-11-01" })).toBe(false);
    expect(await db.outbox.count()).toBe(1);
    await save("entry", id, { amountPaise: 250, date: "2026-11-01" });
    const last = (await db.outbox.toArray()).at(-1)!;
    expect(Object.keys(last.fields)).toEqual(["amountPaise"]);
  });
  it("remote rows merge per field and never overwrite a newer local edit", async () => {
    await save("entry", "e1", { comments: "mine", amountPaise: 100 });
    const mine = (await db.entry.get("e1"))!._c.comments;
    await applyRemote([{ entity: "entry", id: "e1", seq: 1,
      data: { comments: "old remote", means: "Cash" },
      clocks: { comments: [hlc.fmt(1, 0, "dX"), 1, "dX"], means: [hlc.fmt(1, 0, "dX"), 1, "dX"] } }]);
    const r = (await db.entry.get("e1"))!;
    expect(r.comments).toBe("mine");
    expect(r._c.comments).toBe(mine);
    expect(r.means).toBe("Cash");
  });
  it("ignores entity kinds it does not know (newer app on another device)", async () => {
    await applyRemote([{ entity: "futureThing", id: "x", seq: 1, data: { a: 1 }, clocks: { a: [hlc.fmt(1, 0, "d"), 1, "d"] } }]);
    expect(await db.entry.count()).toBe(0);
  });
  it("can rebuild ops for everything with the clocks it holds", async () => {
    await save("account", "acc-x", { name: "Gamma Bank" });
    const ops = await fullStateOps();
    expect(ops.find((o) => o.id === "acc-x")!.fields.name[0]).toBe("Gamma Bank");
  });
});
