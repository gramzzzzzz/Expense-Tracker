import { useLiveQuery } from "dexie-react-hooks";
import { signInAgain } from "../sync/engine";
import { db } from "../data/db";
import { useSync } from "../data/hooks";
import { resolveRejected, syncNow } from "../sync/engine";
import { inr } from "../logic/money";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { confirmDialog } from "./Dialog";

const ago = (t: number | null) => {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

const TITLE: Record<string, string> = {
  idle: "Everything is synced", syncing: "Syncing…", offline: "You're offline", unreachable: "Can't reach the server",
  signin: "Sign in to sync", proxy: "Your login session expired", attention: "Needs attention",
};

export function SyncPill({ onClick }: { onClick: () => void }) {
  const s = useSync();
  const warn = s.state !== "idle" && s.state !== "syncing";
  const label = s.state === "syncing" ? (s.progress ? `Syncing ${s.progress.sent} of ${s.progress.total}` : "Syncing")
    : s.state === "idle" ? (s.pending ? `${s.pending} to sync` : "Synced")
    : s.state === "signin" || s.state === "proxy" ? "Sign in" : s.state === "attention" ? "Check" : s.state === "offline" ? "Offline" : "Unreachable";
  return (
    <button className={`sync ${warn || s.pending ? "off" : ""}`} onClick={onClick}
      aria-label={`${TITLE[s.state]}${s.pending ? `, ${s.pending} waiting` : ""}`}>
      <span className="dot" /><span className="lbl">{label}{warn && s.pending ? " · " : ""}</span>{warn && s.pending ? s.pending : ""}
    </button>
  );
}

export function SyncPanel({ onClose, onSignIn }: { onClose: () => void; onSignIn: () => void }) {
  const s = useSync();
  const waiting = useLiveQuery(async () => {
    const ops = await db.outbox.orderBy("n").toArray();
    const ids = [...new Set(ops.filter((o) => o.entity === "entry").map((o) => o.id))];
    return (await db.entry.bulkGet(ids)).filter(Boolean);
  }, [], []);
  const off = s.state !== "idle" && s.state !== "syncing";
  return (
    <Sheet label="Sync" onClose={onClose} className="notif">
      <div className="phead left"><b>Sync</b><span className="grow" /><button className="iconbtn" aria-label="Close" onClick={onClose}><Icon n="x" /></button></div>
      <div className={`syncstate ${off ? "off" : ""}`}><Icon n={off ? "cloudoff" : "cloud"} />
        <div><b>{TITLE[s.state]}</b>
          <div className="muted ssub">Last synced {ago(s.lastSyncAt)}{s.state === "unreachable" || s.state === "offline" ? " · retrying automatically" : " · syncs automatically"}</div>
          {s.message && <div className="ssub danger">{s.message}</div>}
        </div></div>
      {s.state === "proxy" && <div className="muted ssub" style={{ margin: "8px 2px" }}>The login page in front of the app (e.g. Authelia) needs you to sign in again. Your entries are safe on this device and sync right after.</div>}
      {s.state === "proxy"
        ? <button className="save" onClick={signInAgain}>Sign in again</button>
        : s.state === "signin"
        ? <button className="save" onClick={onSignIn}>Sign in</button>
        : <button className="save" disabled={s.state === "syncing"} onClick={() => void syncNow()}>{s.state === "syncing" ? "Syncing…" : "Sync now"}</button>}
      {s.rejected.length > 0 && (
        <div className="banner" role="alert" style={{ flexWrap: "wrap" }}>{s.rejected.length} change(s) were refused by the server: {s.rejected[0].error}. They are kept on this device.
          <button onClick={() => void resolveRejected(true)}>Retry</button><button className="danger" onClick={async () => { if (await confirmDialog("Discard the refused changes?", "They will not be sent to the server.", "Discard", true)) void resolveRejected(false); }}>Discard</button></div>
      )}
      {s.pending > 0 && <>
        <div className="day"><span>Waiting to sync · {s.pending} change{s.pending > 1 ? "s" : ""}</span></div>
        <div className="list">{waiting.map((e) => e && (
          <div className="tx" key={e.id}><div className="av xf"><span className="syncdot" /></div>
            <div style={{ minWidth: 0 }}><div className="t">{e.party || e.type}</div><div className="s">{e.date}</div></div>
            <div className="amt num">{inr(e.amountPaise ?? 0)}</div></div>))}</div>
      </>}
      <div className="day"><span>Syncs automatically</span></div>
      <div className="card ssub muted" style={{ lineHeight: 1.6 }}>When you open the app or come back to it, when the network returns, shortly after each save, and every minute while it is open. Nothing leaves this device's queue until the server has confirmed it.</div>
    </Sheet>
  );
}
