import { db, getMeta, setMeta, type EntityName, type Op, type Rec } from "./db";
import { deviceIdFresh, uuidv7 } from "./ids";
import * as hlc from "../sync/hlc";

let device: string | null = null;
const listeners = new Set<() => void>();
export const onLocalChange = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export async function deviceId(): Promise<string> {
  if (device) return device;
  let d = await getMeta<string | null>("deviceId", null);
  if (!d) {
    d = deviceIdFresh();
    await setMeta("deviceId", d);
  }
  device = d;
  return d;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Save a change: writes the record and queues one op in a single IndexedDB transaction (E1).
 * Only fields whose value actually changed get a new clock (an unchanged save is not a change).
 * Returns false when nothing changed.
 */
export async function save(entity: EntityName, id: string, patch: Record<string, unknown>): Promise<boolean> {
  const dev = await deviceId();
  const table = db.table(entity);
  const changed = await db.transaction("rw", table, db.outbox, async () => {
    const cur = ((await table.get(id)) as Rec | undefined) ?? ({ id, _c: {} } as Rec);
    const fields: Op["fields"] = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === "id" || k === "_c") continue;
      if (!same(cur[k], v) || cur._c[k] === undefined) fields[k] = [v ?? null, ""];
    }
    const names = Object.keys(fields);
    if (!names.length) return false;
    const stamp = hlc.now(dev);
    const next: Rec = { ...cur, _c: { ...cur._c } };
    for (const k of names) {
      fields[k][1] = stamp;
      next[k] = fields[k][0];
      next._c[k] = stamp;
    }
    await table.put(next);
    await db.outbox.add({ opId: uuidv7(), entity, id, fields, createdAt: Date.now() });
    return true;
  });
  if (changed) listeners.forEach((fn) => fn());
  return changed;
}

export const create = async (entity: EntityName, data: Record<string, unknown>, id = uuidv7()) => {
  await save(entity, id, { createdAt: new Date().toISOString(), ...data });
  return id;
};
export const remove = (entity: EntityName, id: string) => save(entity, id, { deletedAt: new Date().toISOString() });
export const restore = (entity: EntityName, id: string) => save(entity, id, { deletedAt: null });

export interface RemoteChange {
  entity: string;
  id: string;
  data: Record<string, unknown>;
  clocks: Record<string, [string, number, string]>;
  seq: number;
}

/** Merge rows pulled from the server with the same per-field rule the server uses. */
export async function applyRemote(changes: RemoteChange[]) {
  const byEntity = new Map<string, RemoteChange[]>();
  for (const c of changes) {
    if (!(db.tables.some((t) => t.name === c.entity)) || c.entity === "rate") continue; // unknown kind: skip
    byEntity.set(c.entity, [...(byEntity.get(c.entity) ?? []), c]);
  }
  const tables = [...byEntity.keys()].map((e) => db.table(e));
  if (!tables.length) return;
  await db.transaction("rw", tables, async () => {
    for (const [entity, list] of byEntity) {
      const table = db.table(entity);
      for (const c of list) {
        const cur = ((await table.get(c.id)) as Rec | undefined) ?? ({ id: c.id, _c: {} } as Rec);
        const next: Rec = { ...cur, _c: { ...cur._c } };
        let dirty = false;
        for (const [k, [stamp]] of Object.entries(c.clocks)) {
          hlc.receive(stamp);
          const mine = cur._c[k];
          if (mine === undefined || stamp > mine) {
            next[k] = c.data[k];
            next._c[k] = stamp;
            dirty = true;
          }
        }
        if (dirty) await table.put(next);
      }
    }
  });
}

/** Ops for every local record, with the clocks we hold (used when the server's database was replaced). */
export async function fullStateOps(): Promise<Op[]> {
  const ops: Op[] = [];
  for (const t of db.tables) {
    if (t.name === "outbox" || t.name === "meta" || t.name === "rate") continue;
    for (const r of (await t.toArray()) as Rec[]) {
      const fields: Op["fields"] = {};
      for (const [k, stamp] of Object.entries(r._c ?? {})) fields[k] = [r[k] ?? null, stamp];
      if (Object.keys(fields).length) ops.push({ opId: uuidv7(), entity: t.name, id: r.id, fields, createdAt: Date.now() });
    }
  }
  return ops;
}

/** Set the tags of an entry (or expected item). Membership records have their own clocks, so two devices
 * tagging offline never undo each other. */
export async function setLinks(kind: "entryTag" | "expectedTag", ownerId: string, tagIds: string[]) {
  const key = kind === "entryTag" ? "entryId" : "expectedId";
  const current = (await db.table(kind).where(key).equals(ownerId).toArray()) as Rec[];
  const want = new Set(tagIds);
  for (const l of current) if (l.present && !want.has(l.tagId as string)) await save(kind, l.id, { present: false });
  for (const t of want) await save(kind, `${ownerId}:${t}`, { [key]: ownerId, tagId: t, present: true });
}
