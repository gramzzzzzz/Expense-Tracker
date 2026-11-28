import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { db, getMeta, setMeta } from "../data/db";
import { useAllEntries, useExpected, useSettlements, useSync, useTags } from "../data/hooks";
import { save } from "../data/repo";
import { compute, type Notification, type Prefs } from "../logic/notifications";
import { syncNow } from "../sync/engine";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";

export function useNotificationPrefs(): Prefs {
  const s = useLiveQuery(() => db.setting.get("notifications"), []);
  return (s?.value as Prefs) ?? {};
}
export async function pushLocal(n: Notification) {
  const list = await getMeta<Notification[]>("localNotes", []);
  await setMeta("localNotes", [n, ...list.filter((x) => x.key !== n.key)].slice(0, 30));
}

export function useNotifications(): { list: Notification[]; unread: number } {
  const entries = useAllEntries();
  const expected = useExpected();
  const settlements = useSettlements();
  const tags = useTags();
  const sync = useSync();
  const prefs = useNotificationPrefs();
  const links = useLiveQuery(() => db.entryTag.toArray(), [], []);
  const oldest = useLiveQuery(async () => (await db.outbox.orderBy("n").first())?.createdAt ?? null, [], null);
  const state = useLiveQuery(() => db.notifState.toArray(), [], []);
  const local = useLiveQuery(() => getMeta<Notification[]>("localNotes", []), [], []);
  const backupProblem = useLiveQuery(() => getMeta<string | null>("backupProblem", null), [], null);
  const [conflicts, setConflicts] = useState<Parameters<typeof compute>[0]["conflicts"]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 5 * 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (sync.state === "idle" || sync.state === "attention")
      fetch("/api/conflicts", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : [])).then(setConflicts).catch(() => {});
  }, [sync.lastSyncAt, sync.state]);
  return useMemo(() => {
    const all = compute({ now: Date.now(), entries, expected, settlements, tags, entryLinks: links, oldestPendingAt: oldest, pendingCount: sync.pending,
      failingSince: sync.failingSince, lastSyncAt: sync.lastSyncAt, conflicts, backupProblem, local, prefs });
    const st = new Map(state.map((s) => [s.id, s]));
    const list = all.filter((n) => !st.get(n.key)?.clearedAt).map((n) => ({ ...n, read: !!st.get(n.key)?.readAt }));
    return { list, unread: list.filter((n) => !n.read).length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, expected, settlements, tags, links, oldest, sync, conflicts, backupProblem, local, prefs, state, tick]);
}

export function Bell({ onClick }: { onClick: () => void }) {
  const { unread } = useNotifications();
  return (
    <button className="iconbtn bellbtn" aria-label={`Notifications, ${unread} unread`} onClick={onClick}>
      <Icon n="bell" />{unread > 0 && <span className="badge-n">{unread > 9 ? "9+" : unread}</span>}
    </button>
  );
}

export function NotificationPanel({ onClose, onAction }: { onClose: () => void; onAction: (n: Notification) => void }) {
  const { list } = useNotifications();
  const now = new Date().toISOString();
  useEffect(() => {
    const unread = list.filter((n) => !(n as { read?: boolean }).read);
    const t = setTimeout(() => unread.forEach((n) => void save("notifState", n.key, { readAt: now })), 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.length]);
  const clear = (key: string) => save("notifState", key, { clearedAt: new Date().toISOString() });
  const when = (t: number) => {
    const d = (Date.now() - t) / 864e5;
    return d < 1 ? new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : d < 7 ? new Date(t).toLocaleDateString("en-GB", { weekday: "short" }) : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };
  return (
    <Sheet label="Notifications" onClose={onClose} className="notif">
      <div className="phead left"><b>Notifications</b><span className="grow" />
        {list.length > 0 && <button className="link" onClick={() => list.forEach((n) => void clear(n.key))}>Clear all</button>}
        <button className="iconbtn" aria-label="Close" onClick={onClose}><Icon n="x" /></button></div>
      {!list.length && <div className="empty">You're all caught up.</div>}
      {list.map((n) => (
        <div key={n.key} className={`nitem ${(n as { read?: boolean }).read ? "" : "unread"}`}>
          <div className={`nicon ${n.tone}`}>{n.icon}</div>
          <div style={{ minWidth: 0 }}><div className="nt">{n.title}</div>{n.body && <div className="nb">{n.body}</div>}<div className="nw">{when(n.at)}</div></div>
          <div className="nact">
            {n.action && <button className="btn-s" onClick={() => { if (n.action!.kind === "sync") void syncNow(); else onAction(n); }}>{n.action.label}</button>}
            <button className="iconbtn sm" aria-label={`Clear: ${n.title}`} onClick={() => void clear(n.key)}><Icon n="x" /></button>
          </div>
        </div>))}
      <div className="pfoot"><span className="muted">Shown only here, never pushed to your phone</span></div>
    </Sheet>
  );
}
