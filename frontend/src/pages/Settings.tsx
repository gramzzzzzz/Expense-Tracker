import { useLiveQuery } from "dexie-react-hooks";
import { useRef, useState } from "react";
import { db, getMeta } from "../data/db";
import { useAccounts, useCategories, useMeansList, useSync } from "../data/hooks";
import { create, save } from "../data/repo";
import { applyRestore, canPickLocation, chooseLocation, readBackup, saveCopy, turnOff, writeNow, type RestoreRow } from "../backup";
import { EVENTS, pref, type Prefs } from "../logic/notifications";
import { getTheme, setTheme, type Theme } from "../theme";
import { Icon } from "../components/Icon";
import { Check, Select } from "../components/Select";
import { ask } from "../components/Dialog";
import { pushLocal, useNotificationPrefs } from "../components/Notifications";

export function ThemeSwitch({ compact = false }: { compact?: boolean }) {
  const [t, setT] = useState<Theme>(getTheme());
  const opts: [Theme, string, string][] = [["system", "monitor", "System"], ["light", "sun", "Light"], ["dark", "moon", "Dark"]];
  return (
    <div className={`seg theme ${compact ? "small" : ""}`} role="radiogroup" aria-label="Appearance">
      {opts.map(([v, i, l]) => (
        <button key={v} role="radio" aria-checked={t === v} aria-label={l} className={t === v ? "on" : ""}
          onClick={() => { setTheme(v); setT(v); }}><Icon n={i} />{compact ? null : l}</button>
      ))}
    </div>
  );
}

const Row = ({ icon, title, sub, onClick, right }: { icon: string; title: string; sub?: string; onClick?: () => void; right?: string }) => (
  <button className="sline" style={{ width: "100%", textAlign: "left" }} onClick={onClick}><span className="si"><Icon n={icon} /></span>
    <div style={{ flex: 1, minWidth: 0 }}><div>{title}</div>{sub && <div className="muted ssub">{sub}</div>}</div>
    {right && <span className="muted">{right}</span>}{onClick && <Icon n="right" className="chev" />}</button>
);
const inp = { flex: 1, border: "1px solid var(--border)", borderRadius: 10, padding: "8px 10px", background: "var(--surface)" } as const;

function ListEditor({ kind }: { kind: "account" | "means" }) {
  const accounts = useAccounts(true);
  const means = useMeansList();
  const items = kind === "account" ? accounts : means;
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  async function add() {
    const n = name.trim();
    if (!n) return;
    if (items.some((a) => a.name.toLowerCase() === n.toLowerCase())) return setErr(`${n} already exists.`);
    await create(kind, kind === "account" ? { name: n, label: n, color: "#64748b", archived: false, sort: items.length } : { name: n, archived: false, sort: items.length });
    setName(""); setErr(null);
  }
  async function rename(id: string, current: string) {
    const n = (await ask({ title: kind === "account" ? "Rename account" : "Rename means", body: kind === "account" ? "Updates it everywhere." : "Also updates entries using it.", input: current, ok: "Rename" }))?.trim();
    if (!n || n === current) return;
    await save(kind, id, kind === "account" ? { name: n, label: n } : { name: n });
    if (kind === "means") for (const e of await db.entry.where("id").above("").toArray()) if (e.means === current) await save("entry", e.id, { means: n });
  }
  async function merge(id: string, current: string) {
    const target = (await ask({ title: `Merge “${current}” into…`, body: "Type the name of the means to keep. Entries using it are changed.", input: "", placeholder: "e.g. Gpay", ok: "Merge" }))?.trim();
    const to = means.find((m) => m.name.toLowerCase() === (target ?? "").toLowerCase());
    if (!target) return;
    if (!to || to.id === id) return setErr(`No other means called “${target}”.`);
    for (const e of await db.entry.toArray()) if (e.means === current) await save("entry", e.id, { means: to.name });
    await save("means", id, { deletedAt: new Date().toISOString() });
  }
  return (
    <div className="list">
      {items.map((a) => (
        <div className="acct-row" key={a.id}>{kind === "account" && <span className="sw" style={{ background: (a as { color?: string }).color }} />}
          <span style={{ flex: 1, color: a.archived ? "var(--faint)" : undefined }}>{a.name}{a.archived ? " (archived)" : ""}</span>
<span className="acts">
          <button className="link" onClick={() => void rename(a.id, a.name)}>Rename</button>
          {kind === "means" && <button className="link" onClick={() => void merge(a.id, a.name)}>Merge</button>}
          <button className="link" onClick={() => void save(kind, a.id, { archived: !a.archived })}>{a.archived ? "Restore" : "Archive"}</button></span>
        </div>))}
      <div className="inline-add"><input aria-label={`New ${kind}`} placeholder={kind === "account" ? "Add an account, e.g. HDFC" : "Add a means, e.g. Credit card"} value={name}
        onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} style={inp} />
        <button onClick={() => void add()}>Add</button></div>
      {err && <div className="err-text" style={{ padding: "0 14px 10px" }}>{err}</div>}
    </div>
  );
}

function Categories() {
  const cats = useCategories();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"spend" | "income">("spend");
  return (
    <div className="list">
      {cats.map((c) => (
        <div className="acct-row" key={c.id}>
          <span style={{ width: 22, textAlign: "center", flex: "none" }}>{c.emoji}</span><span style={{ flex: 1 }}>{c.name}<div className="muted ssub">{c.kind === "income" ? "Income" : c.countsAs === "investment" ? "Spending · investment, not counted in expenses" : "Spending · expense"}</div></span>
<span className="acts">
          <button className="link" onClick={async () => { const n = (await ask({ title: "Rename category", input: c.name, ok: "Rename" }))?.trim(); if (n) await save("category", c.id, { name: n }); }}>Rename</button>
          <button className="link" onClick={async () => { const e = (await ask({ title: "Emoji for " + c.name, input: c.emoji ?? "", ok: "Save" }))?.trim(); if (e !== undefined && e !== null) await save("category", c.id, { emoji: e }); }}>Emoji</button>
          {c.kind === "spend" && <button className="link" onClick={() => void save("category", c.id, { countsAs: c.countsAs === "investment" ? "everyday" : "investment" })}>{c.countsAs === "investment" ? "Count as expense" : "Count as investment"}</button>}
          <button className="link" onClick={() => void save("category", c.id, { archived: true })}>Archive</button></span>
        </div>))}
      <div className="inline-add"><input aria-label="New category" placeholder="Add a category" value={name} onChange={(e) => setName(e.target.value)} style={inp} />
        <Select label="Category kind" compact value={kind} onChange={setKind} options={[{ value: "spend" as const, label: "Spending" }, { value: "income" as const, label: "Income" }]} />
        <button onClick={async () => { if (!name.trim()) return; await create("category", { name: name.trim(), emoji: "•", color: "#64748b", kind, countsAs: "everyday", archived: false, sort: 200 }); setName(""); }}>Add</button></div>
    </div>
  );
}

function NotificationSettings() {
  const prefs = useNotificationPrefs();
  const set = (id: string, v: { on: boolean; threshold?: number }) => save("setting", "notifications", { value: { ...prefs, [id]: v } as Prefs });
  return (
    <div className="list">{EVENTS.map((ev) => {
      const p = pref(prefs, ev.id);
      return (
        <div className="acct-row" key={ev.id}>
          <span style={{ flex: 1 }}><Check label={ev.label} checked={p.on} onChange={(v) => void set(ev.id, { on: v, threshold: p.threshold })}>{ev.label}</Check></span>
          {ev.choices && <Select compact label={`${ev.label} threshold`} value={p.threshold ?? ev.choices[0]} onChange={(v) => void set(ev.id, { on: p.on, threshold: v })}
            options={ev.choices.map((c) => ({ value: c, label: ev.unit === "hours" ? (c < 48 ? `${c} h` : `${c / 24} days`) : `${c} ${ev.unit}` }))} />}
        </div>);
    })}</div>
  );
}

function Backup() {
  const name = useLiveQuery(() => getMeta<string | null>("backupName", null), [], null);
  const at = useLiveQuery(() => getMeta<number | null>("backupWrittenAt", null), [], null);
  const count = useLiveQuery(() => getMeta<number>("backupCount", 0), [], 0);
  const problem = useLiveQuery(() => getMeta<string | null>("backupProblem", null), [], null);
  const [rows, setRows] = useState<RestoreRow[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const when = at ? new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";
  const counts = rows && { new: rows.filter((r) => r.status === "new").length, present: rows.filter((r) => r.status === "present").length,
    newer: rows.filter((r) => r.status === "newer-here").length, deleted: rows.filter((r) => r.status === "deleted-here").length };
  return (
    <>
      <div className="list">
        {canPickLocation() ? (<>
          <div className="sline"><span className="si"><Icon n="file" /></span><div style={{ flex: 1, minWidth: 0 }}>
            <div>{name ? name : "No backup file chosen"}</div>
            <div className="muted ssub">{name ? `Holds unsynced changes only · ${count} now · written ${when}` : "Choose where to keep a copy of unsynced changes."}</div>
            {problem && <div className="ssub danger">{problem}</div>}</div></div>
          <div className="row-actions" style={{ padding: "0 14px 12px" }}>
            <button onClick={() => void chooseLocation().catch(() => {})}>{name ? "Change location" : "Choose location"}</button>
            {name && <button onClick={() => void writeNow(true)}>Write now</button>}
            {name && <button onClick={() => void turnOff()}>Turn off</button>}</div>
          {name && <div className="muted ssub" style={{ padding: "0 14px 12px" }}>The browser shows only the file name, not the folder. Changing the location leaves the old file as it is.</div>}
        </>) : (
          <div className="sline"><span className="si"><Icon n="file" /></span><div style={{ flex: 1 }}><div>Save a backup copy</div>
            <div className="muted ssub">This browser can't write to a folder you choose, so save a copy through the share sheet. Last saved {when}.</div></div>
            <button className="btn-s" onClick={() => void saveCopy()}>Save now</button></div>)}
        <Row icon="upload" title="Restore from a backup file" sub="Adds unsynced changes from a backup made on any device" onClick={() => file.current?.click()} />
        <input ref={file} type="file" accept=".xlsx" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          try { setRows(await readBackup(f)); setMsg(null); } catch (x) { setMsg(String((x as Error).message)); }
        }} />
      </div>
      {msg && <div className="banner">{msg}</div>}
      {rows && counts && (
        <div className="card" style={{ marginTop: 10 }}><h3>Restore preview</h3>
          <p className="ssub">{counts.new} new · {counts.present} already here · {counts.newer} edited later here (kept) · {counts.deleted} deleted here (will be restored)</p>
          <div style={{ maxHeight: 220, overflow: "auto" }}>{rows.map((r) => <div key={r.op.opId} className="ssub"><b>{({ new: "New", present: "Already here", "newer-here": "Newer here", "deleted-here": "Deleted here" })[r.status]}</b> · {r.label}</div>)}</div>
          <div className="row-actions"><button onClick={() => setRows(null)}>Cancel</button>
            <button disabled={!counts.new && !counts.deleted} onClick={async () => {
              const n = await applyRestore(rows);
              await pushLocal({ key: `restore:${Date.now()}`, event: "restoreDone", icon: "✓", tone: "ok", at: Date.now(),
                title: "Restore finished", body: `Added ${n} change(s) · already present ${counts.present} · kept newer version ${counts.newer}` });
              setRows(null); setMsg(`Restored ${n} change(s). They will sync like any other change.`);
            }}>Restore {counts.new + counts.deleted}</button></div></div>)}
    </>
  );
}

export function SettingsPage({ onSync, onLogout, onInsights, onAll }: { onSync: () => void; onLogout: () => void; onInsights: () => void; onAll: () => void }) {
  const sync = useSync();
  const [open, setOpen] = useState<string | null>(null);
  const section = (id: string, title: string, sub: string, icon: string, body: React.ReactNode) => (
    <div className="sgroup" key={id}><h4>{title}</h4>
      {open === id ? body : <div className="list"><Row icon={icon} title={title} sub={sub} onClick={() => setOpen(id)} /></div>}</div>);
  return (
    <>
      <div className="sgroup"><h4>Appearance</h4><div className="card"><ThemeSwitch />
        <p className="muted ssub" style={{ margin: "10px 2px 0" }}>System follows your phone or computer. Saved on this device.</p></div></div>
      {section("accounts", "Accounts", "Only these can be picked on entries. Add, rename or archive.", "bank", <ListEditor kind="account" />)}
      {section("means", "Means", "Gpay, net banking… Rename or merge spellings.", "card", <ListEditor kind="means" />)}
      {section("categories", "Categories", "Rename, add, archive; choose which count as investments.", "folder", <Categories />)}
      {section("notifications", "Notifications", "Choose which events appear in the bell, and when.", "bell", <NotificationSettings />)}
      <div className="sgroup"><h4>Offline safety</h4><Backup /></div>
      <div className="sgroup"><h4>Your data</h4><div className="list">
        <Row icon="list" title="All entries" sub="Search and filter across every month" onClick={onAll} />
        <Row icon="chart" title="Insights" sub="Last 12 months, categories, top places" onClick={onInsights} />
        <Row icon="download" title="Export to Excel (.xlsx)" sub="Monthly tabs in your sheet's layout, with totals formulas" onClick={() => { location.href = "/api/export.xlsx"; }} />
      </div></div>
      <div className="sgroup"><h4>Sync</h4><div className="list">
        <Row icon="cloud" title="Sync and devices" sub={sync.pending ? `${sync.pending} waiting` : "All synced"} onClick={onSync} />
        <Row icon="logout" title="Sign out" sub="Data on this device is kept" onClick={onLogout} />
      </div></div>
    </>
  );
}
