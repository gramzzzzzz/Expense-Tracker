// Sync engine (design doc 6.3, 6.5, 6.6). The UI never calls the network; only this module does.
import { db, getMeta, setMeta, type Op } from "../data/db";
import { applyRemote, deviceId, fullStateOps, onLocalChange, type RemoteChange } from "../data/repo";
import * as hlc from "./hlc";

export const SCHEMA = 1;
const BATCH = 500;
const TIMEOUT_MS = 8000;
const MIN_BACKOFF = 5000;
const MAX_BACKOFF = 5 * 60_000;

export type SyncState = "idle" | "syncing" | "offline" | "unreachable" | "signin" | "proxy" | "attention";
export interface SyncStatus {
  state: SyncState;
  pending: number;
  lastSyncAt: number | null;
  lastAttemptAt: number | null;
  failingSince: number | null;
  progress: { sent: number; total: number } | null;
  message: string | null;
  rejected: { opId: string; error: string }[];
  conflicts: number;
}

let status: SyncStatus = {
  state: "idle", pending: 0, lastSyncAt: null, lastAttemptAt: null, failingSince: null,
  progress: null, message: null, rejected: [], conflicts: 0,
};
const subs = new Set<() => void>();
export const getStatus = () => status;
export const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => subs.delete(fn);
};
function set(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  subs.forEach((f) => f());
}

export async function refreshPending() {
  set({ pending: await db.outbox.count() });
}

class AuthNeeded extends Error {}
/** A login proxy in front of the app (Authelia, Cloudflare Access) wants the user to sign in again. */
class ProxyAuthNeeded extends Error {}
/**
 * Leave the app for a page the service worker never serves, so the login proxy gets a real request and can show its
 * sign-in page. A plain reload doesn't work: the service worker answers it from the cache, even on phones.
 */
export const signInAgain = () => location.assign("/api/reauth");
class Unreachable extends Error {}

async function post(body: unknown): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let r: Response;
  try {
    r = await fetch("/api/sync", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Requested-With": "expense-tracker" },
      body: JSON.stringify(body),
      signal: ctl.signal,
      redirect: "manual", // a proxy redirecting to its login page must not look like "server unreachable"
    });
  } catch {
    throw new Unreachable("network");
  } finally {
    clearTimeout(t);
  }
  if (r.type === "opaqueredirect" || (r.status >= 300 && r.status < 400)) throw new ProxyAuthNeeded();
  const type = r.headers.get("content-type") ?? "";
  const json = type.includes("application/json");
  // The app's own 401/403 is JSON with a "detail"; a proxy's 401/403 (or an HTML login page) is not.
  if ((r.status === 401 || r.status === 403) && !json) throw new ProxyAuthNeeded();
  if (r.status === 401 || r.status === 403) throw new AuthNeeded();
  if (!json) {
    if (r.ok) throw new ProxyAuthNeeded();
    throw new Unreachable(`HTTP ${r.status}`);
  }
  if (r.status === 426) throw new Error("This version is too old for the server. Reload to update.");
  if (r.status >= 500 || r.status === 429) throw new Unreachable(`HTTP ${r.status}`);
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.detail ?? `HTTP ${r.status}`);
  return r.json();
}

async function syncOnceInner() {
  const dev = await deviceId();
  set({ state: "syncing", lastAttemptAt: Date.now(), message: null });
  let cursor = await getMeta<number>("cursor", 0);
  let dbId = await getMeta<string | null>("dbId", null);
  const total = await db.outbox.count();
  let sent = 0;
  for (let round = 0; round < 10_000; round++) {
    const batch: Op[] = await db.outbox.orderBy("n").limit(BATCH).toArray();
    if (total > BATCH) set({ progress: { sent, total } });
    const sentAt = Date.now();
    const res = await post({
      deviceId: dev,
      deviceName: navigator.userAgent.includes("Mobile") ? "Phone" : "Computer",
      schema: SCHEMA,
      cursor,
      dbId,
      ops: batch.map(({ opId, entity, id, fields }) => ({ opId, entity, id, fields })),
    });
    const receivedAt = Date.now();
    hlc.setOffset(Math.round(res.serverTime - (sentAt + receivedAt) / 2));

    if (res.reset && dbId) {
      // The server's database is not the one we synced with (restored or replaced): re-send everything.
      await db.transaction("rw", db.outbox, db.meta, async () => {
        for (const op of await fullStateOps()) await db.outbox.add(op);
        await setMeta("cursor", 0);
        await setMeta("dbId", res.dbId);
      });
      cursor = 0;
      dbId = res.dbId;
      continue;
    }
    const done = new Set<string>([...res.acked, ...res.rejected.map((r: { opId: string }) => r.opId)]);
    await db.transaction("rw", db.outbox, async () => {
      const ns = batch.filter((o) => done.has(o.opId)).map((o) => o.n!);
      await db.outbox.bulkDelete(ns);
    });
    if (batch.length && done.size === 0) throw new Error("The server did not accept any change in this batch.");
    sent += batch.length;
    await applyRemote(res.changes as RemoteChange[]);
    cursor = res.cursor;
    dbId = res.dbId;
    await setMeta("cursor", cursor);
    await setMeta("dbId", dbId);
    if (res.rejected.length) {
      // Refused changes are kept (never silently lost, E1) so they can be retried, e.g. after an app update.
      const why = new Map<string, string>(res.rejected.map((r: { opId: string; error: string }) => [r.opId, r.error]));
      const prev = await getMeta<(Op & { error: string })[]>("rejectedOps", []);
      const add = batch.filter((o) => why.has(o.opId)).map((o) => ({ ...o, error: why.get(o.opId)! }));
      await setMeta("rejectedOps", [...prev, ...add]);
      await setMeta("rejected", [...prev, ...add].map((o) => ({ opId: o.opId, error: o.error })));
    }
    if (res.conflicts) set({ conflicts: status.conflicts + res.conflicts });
    const remaining = await db.outbox.count();
    set({ pending: remaining });
    if (!res.hasMore && (remaining === 0 || batch.length === 0)) break;
  }
  const rejected = await getMeta<SyncStatus["rejected"]>("rejected", []);
  set({
    state: rejected.length || status.conflicts ? "attention" : "idle",
    lastSyncAt: Date.now(), failingSince: null, progress: null, rejected,
  });
  await setMeta("lastSyncAt", Date.now());
}

let running: Promise<void> | null = null;
let backoff = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** Run one sync now. Only one tab syncs at a time (Web Locks); others skip. */
export function syncNow(): Promise<void> {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (running) return running;
  const work = async () => {
    try {
      await syncOnceInner();
      backoff = 0;
    } catch (e) {
      await refreshPending();
      if (e instanceof ProxyAuthNeeded) set({ state: "proxy", progress: null });
      else if (e instanceof AuthNeeded) set({ state: "signin", progress: null });
      else {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        set({
          state: e instanceof Unreachable ? (offline ? "offline" : "unreachable") : "attention",
          failingSince: status.failingSince ?? Date.now(), progress: null,
          message: e instanceof Unreachable ? null : String((e as Error).message ?? e),
        });
        if (e instanceof Unreachable) {
          backoff = Math.min(backoff ? backoff * 2 : MIN_BACKOFF, MAX_BACKOFF);
          const jitter = backoff * (0.8 + Math.random() * 0.4);
          retryTimer = setTimeout(() => void syncNow(), jitter);
        }
      }
    }
  };
  const locks = (typeof navigator !== "undefined" && (navigator as any).locks) || null;
  running = (locks
    ? locks.request("ledger-sync", { ifAvailable: true }, async (lock: unknown) => (lock ? work() : undefined))
    : work()
  ).finally(() => {
    running = null;
  });
  return running!;
}

let debounce: ReturnType<typeof setTimeout> | null = null;
let started = false;

/** Automatic triggers: start, return to app, network back, every 60 s, 1.5 s after a save. */
export function startSync() {
  if (started) return;
  started = true;
  void refreshPending().then(async () => {
    set({ lastSyncAt: await getMeta<number | null>("lastSyncAt", null), rejected: await getMeta("rejected", []) });
  });
  void syncNow();
  onLocalChange(() => {
    void refreshPending();
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void syncNow(), 1500);
  });
  addEventListener("online", () => void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === "visible" && !retryTimer) void syncNow();
  }, 60_000);
}

/** Put refused changes back in the queue (after an update fixed the cause) or drop them. */
export async function resolveRejected(retry: boolean) {
  const ops = await getMeta<(Op & { error?: string })[]>("rejectedOps", []);
  if (retry) for (const { error: _e, n: _n, ...op } of ops) await db.outbox.add(op as Op);
  await setMeta("rejectedOps", []);
  await setMeta("rejected", []);
  set({ rejected: [], conflicts: 0, state: status.state === "attention" ? "idle" : status.state });
  await refreshPending();
  if (retry) void syncNow();
}
export const clearRejected = () => resolveRejected(false);
