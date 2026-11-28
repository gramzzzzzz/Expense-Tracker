import { useCallback, useEffect, useState } from "react";
import { db, getMeta, setMeta, type Entry } from "./data/db";
import { authStatus, logout } from "./api";
import { startSync, subscribe, syncNow, getStatus } from "./sync/engine";
import { save } from "./data/repo";
import { useSync, useTags } from "./data/hooks";
import { monthLong, shiftMonth, thisMonth } from "./logic/dates";
import { toPaise } from "./logic/currency";
import { getRate } from "./logic/rates";
import { startBackupWriter } from "./backup";
import { EntryForm, type Preset } from "./components/EntryForm";
import { Icon } from "./components/Icon";
import { MonthPicker } from "./components/MonthPicker";
import { SyncPanel, SyncPill } from "./components/SyncPanel";
import { Bell, NotificationPanel } from "./components/Notifications";
import { SearchSheet } from "./components/Search";
import { MonthPage } from "./pages/Month";
import { AuthPage } from "./pages/Auth";
import { SettingsPage, ThemeSwitch } from "./pages/Settings";
import { TagPage, TagsPage } from "./pages/Tags";
import { ExpectedForm, ExpectedPage } from "./pages/Expected";
import { InsightsPage } from "./pages/Insights";
import type { Notification } from "./logic/notifications";

type Gate = "loading" | "setup" | "login" | "app" | "first-offline";
type View = "month" | "settings" | "tags" | "tag" | "expected" | "insights";
interface Route { view: View; month: string; id?: string }

function readHash(): Route {
  const m = /^#\/(month|settings|tags|tag|expected|insights)(?:\/([\w:.-]+))?/.exec(location.hash);
  const view = (m?.[1] as View) ?? "month";
  if (view === "month") return { view, month: m?.[2] && /^\d{4}-\d{2}$/.test(m[2]) ? m[2] : thisMonth() };
  return { view, month: sessionStorage.getItem("month") ?? thisMonth(), id: m?.[2] };
}
const TITLES: Record<View, string> = { month: "", settings: "Settings", tags: "Tags", tag: "Tag", expected: "Expected", insights: "Insights" };
const isIosTab = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator as { standalone?: boolean }).standalone && !matchMedia("(display-mode: standalone)").matches;

/** Foreign-currency entries saved without a rate get one as soon as it can be fetched. */
async function fillMissingRates() {
  const todo = (await db.entry.toArray()).filter((e) => !e.deletedAt && e.currency && e.currency !== "INR" && e.fxSource === "none" && e.amountMinor);
  for (const e of todo) {
    const r = await getRate(e.date, e.currency!);
    if (r) await save("entry", e.id, { fxRate: r.rate, fxSource: "daily", amountPaise: toPaise(e.amountMinor as number, e.currency!, r.rate) });
  }
}

export function App({ updateReady, applyUpdate }: { updateReady: boolean; applyUpdate: () => void }) {
  const [gate, setGate] = useState<Gate>("loading");
  const [route, setRoute] = useState(readHash());
  const [form, setForm] = useState<{ entry?: Entry; preset?: Preset } | null>(null);
  const [expForm, setExpForm] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<null | "picker" | "sync" | "signin" | "notif" | "search">(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void } | null>(null);
  const [iosHint, setIosHint] = useState(false);
  const [restoreHint, setRestoreHint] = useState(false);
  const sync = useSync();
  const pinnedTags = useTags(false).filter((t) => t.pinned);

  const decide = useCallback(async () => {
    const hasLocal = !!(await getMeta<string | null>("dbId", null));
    const st = await authStatus();
    if (st === null) setGate(hasLocal ? "app" : "first-offline");
    else if (!st.setup) setGate("setup");
    else if (!st.authenticated && !hasLocal) setGate("login");
    else setGate("app");
  }, []);
  useEffect(() => void decide(), [decide]);
  useEffect(() => {
    if (gate !== "app") return;
    startSync();
    const backup = startBackupWriter();
    let last = getStatus().lastSyncAt;
    const off = subscribe(() => {
      const s = getStatus();
      if (s.lastSyncAt !== last) { last = s.lastSyncAt; backup(); void fillMissingRates(); }
    });
    void (async () => setIosHint(isIosTab() && !(await getMeta("iosHintSeen", false))))();
    return () => { off(); };
  }, [gate]);
  useEffect(() => {
    const on = () => setRoute(readHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => { if (route.view === "month") sessionStorage.setItem("month", route.month); }, [route]);
  useEffect(() => { if (new URLSearchParams(location.search).get("add") === "1") setForm({}); }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const go = (view: View, arg?: string) => {
    location.hash = view === "month" ? `#/month/${arg ?? route.month}` : `#/${view}${arg ? "/" + arg : ""}`;
  };
  const busy = !!form || !!expForm || !!overlay;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy || (e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
      if (e.key === "n") { e.preventDefault(); setForm({}); }
      if (e.key === "/" || (e.key === "k" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); setOverlay("search"); }
      if (route.view === "month" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) go("month", shiftMonth(route.month, e.key === "ArrowLeft" ? -1 : 1));
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  async function onNotif(n: Notification) {
    setOverlay(null);
    const a = n.action!;
    if (a.kind === "expected") { go("expected"); setExpForm(a.id!); }
    if (a.kind === "tag") go("tag", a.id);
    if (a.kind === "entry") { const e = await db.entry.get(a.id!); if (e) setForm({ entry: e }); }
    if (a.kind === "backup") go("settings");
    if (a.kind === "conflicts") {
      await fetch(`/api/conflicts/${a.id}/resolve`, { method: "POST", headers: { "X-Requested-With": "expense-tracker" } }).catch(() => {});
      setToast({ msg: "Kept the later edit. The other value was: " + n.body.split("replaced ")[1] });
      await save("notifState", n.key, { clearedAt: new Date().toISOString() });
    }
  }

  if (gate === "loading") return null;
  if (gate === "setup") return <AuthPage mode="setup" onDone={() => setGate("app")} />;
  // A device signing in to an existing ledger with no local data may be a replaced phone or cleared browser.
  if (gate === "login") return <AuthPage mode="login" onDone={async () => { setGate("app"); if (!(await getMeta("restoreHintSeen", false))) setRestoreHint(true); }} />;
  if (gate === "first-offline")
    return <div className="auth"><h1>Connect once to start</h1><p className="muted">This device has no data yet. Open the app once while the server is reachable; after that it works offline.</p>
      <button className="save" onClick={() => void decide()}>Try again</button></div>;
  if (overlay === "signin") return <AuthPage mode="login" onDone={() => { setOverlay(null); void syncNow(); }} />;

  const [mon, yr] = [monthLong(route.month), route.month.slice(0, 4)];
  const nav = (v: View, icon: string, label: string) => (
    <button className={`nav ${route.view === v || (v === "tags" && route.view === "tag") ? "on" : ""}`} aria-current={route.view === v ? "page" : undefined} onClick={() => go(v)}><Icon n={icon} />{label}</button>
  );
  const tab = (v: View, icon: string, label: string, also: View[] = []) => (
    <button className={`tab ${route.view === v || also.includes(route.view) ? "on" : ""}`} onClick={() => go(v)}><Icon n={icon} />{label}</button>
  );
  return (
    <div className="shell">
      <aside className="side"><div className="brand"><i />Ledger</div>
        {nav("month", "home", "Months")}{nav("tags", "tag", "Tags")}
        {pinnedTags.map((t) => <button key={t.id} className={`nav ${route.view === "tag" && route.id === t.id ? "on" : ""}`} style={{ paddingLeft: 30 }} onClick={() => go("tag", t.id)}>
          <span className="sw" style={{ width: 10, height: 10, borderRadius: 3, background: t.color }} />{t.emoji} {t.name}</button>)}
        {nav("expected", "clock", "Expected")}{nav("insights", "chart", "Insights")}{nav("settings", "settings", "Settings")}
        <div className="sidefoot"><ThemeSwitch compact /></div>
        <button className="addbtn" onClick={() => setForm({})}><Icon n="plus" />New entry <kbd>N</kbd></button></aside>
      <main className="main">
        <header className="topbar">
          {route.view === "month" ? (
            <div className="monthnav">
              <button className="iconbtn sm" aria-label="Previous month" onClick={() => go("month", shiftMonth(route.month, -1))}><Icon n="left" /></button>
              <button className="mtitle" aria-haspopup="dialog" aria-label={`${mon} ${yr}, choose month and year`} onClick={() => setOverlay("picker")}>
                {mon} <span className="yr">{yr}</span><Icon n="down" className="chev" /></button>
              <button className="iconbtn sm" aria-label="Next month" onClick={() => go("month", shiftMonth(route.month, 1))}><Icon n="right" /></button>
            </div>) : <h1>{TITLES[route.view]}</h1>}
          <span className="grow" />
          <button className="iconbtn" aria-label="Search" onClick={() => setOverlay("search")}><Icon n="search" /></button>
          <Bell onClick={() => setOverlay("notif")} />
          <SyncPill onClick={() => setOverlay("sync")} />
        </header>
        {sync.state === "signin" && <div className="banner">Your session expired. Entries are saved on this device and will sync after you sign in.
          <button onClick={() => setOverlay("signin")}>Sign in</button></div>}
        {iosHint && <div className="banner">On iPhone, add Ledger to your Home Screen (Share → Add to Home Screen). In a Safari tab, iOS may clear offline data after 7 days without use.
          <button onClick={() => { setIosHint(false); void setMeta("iosHintSeen", true); }}>OK</button></div>}
        {restoreHint && <div className="banner">New device or cleared browser data? If you had changes that never synced, restore them from your backup file in Settings → Offline safety.
          <button onClick={() => { setRestoreHint(false); void setMeta("restoreHintSeen", true); }}>Dismiss</button></div>}
        {route.view === "month" && <MonthPage month={route.month} onEdit={(entry) => setForm({ entry })} onAdd={() => setForm({})} onTag={(id) => go("tag", id)} />}
        {route.view === "tags" && <TagsPage onOpen={(id) => go("tag", id)} />}
        {route.view === "tag" && route.id && <TagPage id={route.id} onEdit={(entry) => setForm({ entry })} onBack={() => go("tags")} />}
        {route.view === "expected" && <ExpectedPage onSettle={(preset) => setForm({ preset })} />}
        {route.view === "insights" && <InsightsPage />}
        {route.view === "settings" && <SettingsPage onInsights={() => go("insights")} onSync={() => setOverlay("sync")}
          onLogout={async () => { await logout().catch(() => {}); setGate("login"); }} />}
      </main>
      <nav className="tabbar">
        {tab("month", "home", "Months")}{tab("tags", "tag", "Tags", ["tag"])}
        <button className="fab" aria-label="Add entry" onClick={() => setForm({})}><Icon n="plus" /></button>
        {tab("expected", "clock", "Expected")}{tab("settings", "more", "More", ["insights"])}
      </nav>
      {form && <EntryForm entry={form.entry} preset={form.preset} onClose={() => setForm(null)} onSaved={(msg, undo) => setToast({ msg, undo })} />}
      {expForm && <ExpectedFormLoader id={expForm} onClose={() => setExpForm(null)} />}
      {overlay === "picker" && <MonthPicker month={route.month} onClose={() => setOverlay(null)} onPick={(m) => { setOverlay(null); go("month", m); }} />}
      {overlay === "sync" && <SyncPanel onClose={() => setOverlay(null)} onSignIn={() => setOverlay("signin")} />}
      {overlay === "notif" && <NotificationPanel onClose={() => setOverlay(null)} onAction={(n) => void onNotif(n)} />}
      {overlay === "search" && <SearchSheet onClose={() => setOverlay(null)} onEdit={(entry) => setForm({ entry })} />}
      {toast && <div className="toast" role="status">{toast.msg}{toast.undo && <button onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}</div>}
      {updateReady && !form && <div className="toast" role="status">New version available<button onClick={applyUpdate}>Reload</button></div>}
    </div>
  );
}

function ExpectedFormLoader({ id, onClose }: { id: string; onClose: () => void }) {
  const [item, setItem] = useState<import("./data/db").Expected | null | undefined>(undefined);
  useEffect(() => { void db.expected.get(id).then((x) => setItem(x ?? null)); }, [id]);
  if (item === undefined) return null;
  if (item === null) { onClose(); return null; }
  return <ExpectedForm item={item} onClose={onClose} />;
}
