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
import { Sheet } from "../components/Sheet";
import type { Category } from "../data/db";
import { confirmDialog } from "../components/Dialog";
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

const EMOJI = ["🍽", "🛒", "⛽", "🚗", "✈", "🏠", "💡", "📱", "🩺", "💊", "🎬", "🎮", "🎁", "👪", "🎓", "👕", "💇", "🐾", "🧾", "💸", "📈", "🏦", "💰", "🪙", "🎉", "🛠", "📦", "☕", "🍺", "•"];
const COLORS = ["#0f766e", "#4b45d6", "#c026d3", "#ea580c", "#2563eb", "#16a34a", "#db2777", "#a16207", "#0891b2", "#64748b"];

/** Opens a small editor sheet; used for categories, accounts and means so they all work the same way. */
function useUsage() {
  return useLiveQuery(async () => {
    const m = { cat: new Map<string, number>(), acct: new Map<string, number>(), means: new Map<string, number>() };
    for (const e of await db.entry.toArray()) {
      if (e.deletedAt) continue;
      if (e.categoryId) m.cat.set(e.categoryId, (m.cat.get(e.categoryId) ?? 0) + 1);
      for (const a of [e.accountId, e.toAccountId]) if (a) m.acct.set(a, (m.acct.get(a) ?? 0) + 1);
      if (e.means) m.means.set(e.means.toLowerCase(), (m.means.get(e.means.toLowerCase()) ?? 0) + 1);
    }
    return m;
  }, [], null);
}
const uses = (n: number | undefined) => (n ? `${n} entr${n === 1 ? "y" : "ies"}` : "Not used yet");

function CategoryEditor({ cat, kind, onClose }: { cat?: Category; kind: "spend" | "income"; onClose: () => void }) {
  const cats = useCategories(true);
  const usage = useUsage();
  const [name, setName] = useState(cat?.name ?? "");
  const [emoji, setEmoji] = useState(cat?.emoji ?? EMOJI[0]);
  const [color, setColor] = useState(cat?.color ?? COLORS[cats.length % COLORS.length]);
  const [k, setK] = useState<"spend" | "income">(cat?.kind ?? kind);
  const [inv, setInv] = useState(cat?.countsAs === "investment");
  const [err, setErr] = useState<string | null>(null);
  const used = cat ? usage?.cat.get(cat.id) ?? 0 : 0;
  async function submit() {
    const n = name.trim();
    if (!n) return setErr("Give the category a name.");
    if (cats.some((c) => c.id !== cat?.id && !c.deletedAt && c.name.toLowerCase() === n.toLowerCase())) return setErr(`There is already a category called “${n}”.`);
    const data = { name: n, emoji: emoji.trim() || "•", color, kind: k, countsAs: k === "spend" && inv ? "investment" : "everyday" };
    if (cat) await save("category", cat.id, data);
    else await create("category", { ...data, archived: false, sort: 100 + cats.length });
    onClose();
  }
  return (
    <Sheet label={cat ? "Edit category" : "New category"} onClose={onClose}>
      <div className="tag-ed">
        <div className="phead left"><b>{cat ? "Edit category" : "New category"}</b></div>
        <div className="tag-ed-name">
          <span className="tag-ed-preview" style={{ background: color + "22", color }} aria-hidden>{emoji}</span>
          <div className="field grow"><label htmlFor="cname">Name</label><input id="cname" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} placeholder={k === "spend" ? "e.g. Pets" : "e.g. Freelance"} /></div>
        </div>
        <div className="te-sec"><div className="te-lbl">Type</div>
          <div className="seg" role="radiogroup" aria-label="Type" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <button type="button" role="radio" aria-checked={k === "spend"} className={k === "spend" ? "on" : ""} disabled={used > 0 && k !== "spend"} onClick={() => setK("spend")}>Spending</button>
            <button type="button" role="radio" aria-checked={k === "income"} className={k === "income" ? "on" : ""} disabled={used > 0 && k !== "income"} onClick={() => setK("income")}>Income</button>
          </div>
          {used > 0 && <div className="muted te-note">Used by {uses(used)}, so its type stays as it is.</div>}</div>
        {k === "spend" && <div className="te-sec"><div className="te-lbl">Counts as</div>
          <div className="te-radios" role="radiogroup" aria-label="Counts as">
            <button type="button" role="radio" aria-checked={!inv} className={`te-radio ${!inv ? "on" : ""}`} onClick={() => setInv(false)}><i /><span>Expense<span className="muted ssub" style={{ display: "block" }}>Day-to-day spending; counted in Expenses in Insights</span></span></button>
            <button type="button" role="radio" aria-checked={inv} className={`te-radio ${inv ? "on" : ""}`} onClick={() => setInv(true)}><i /><span>Investment<span className="muted ssub" style={{ display: "block" }}>Money put away (SIPs, gold, stocks); shown separately</span></span></button>
          </div></div>}
        <div className="te-sec"><div className="te-lbl">Icon</div>
          <div className="te-swatches" role="radiogroup" aria-label="Icon">{EMOJI.map((em) => (
            <button key={em} type="button" role="radio" aria-checked={em === emoji} className={`te-emoji ${em === emoji ? "on" : ""}`} onClick={() => setEmoji(em)}>{em}</button>))}
            <input className="te-input te-emoji-in" aria-label="Or type any emoji" placeholder="Other" maxLength={4} value={EMOJI.includes(emoji) ? "" : emoji} onChange={(e) => setEmoji(e.target.value || EMOJI[0])} /></div></div>
        <div className="te-sec"><div className="te-lbl">Colour</div>
          <div className="te-swatches" role="radiogroup" aria-label="Colour">{COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-label={`Colour ${c}`} aria-checked={c === color} className={`te-color ${c === color ? "on" : ""}`} onClick={() => setColor(c)} style={{ background: c }} />))}</div></div>
        {err && <div className="err-text" role="alert">{err}</div>}
        <button className="save" onClick={() => void submit()}>{cat ? "Save category" : "Add category"}</button>
        {cat && <div className="te-danger">
          <button className="danger" onClick={async () => { await save("category", cat.id, { archived: !cat.archived }); onClose(); }}>{cat.archived ? "Restore" : "Archive"}</button>
          <span className="muted">{cat.archived ? "Brings it back to the category list." : `Hides it from the entry form. ${used ? `Its ${uses(used)} keep the category.` : ""}`}</span></div>}
      </div>
    </Sheet>
  );
}

function Categories() {
  const cats = useCategories(true);
  const usage = useUsage();
  const [edit, setEdit] = useState<{ cat?: Category; kind: "spend" | "income" } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const live = cats.filter((c) => !c.archived);
  const archived = cats.filter((c) => c.archived);
  const group = (kind: "spend" | "income", title: string) => (
    <div className="set-group">
      <div className="set-group-h"><span>{title}</span><button className="link" onClick={() => setEdit({ kind })}><Icon n="plus" />Add</button></div>
      {live.filter((c) => c.kind === kind).map((c) => (
        <button key={c.id} className="set-row" onClick={() => setEdit({ cat: c, kind })}>
          <span className="set-ic" style={{ background: (c.color ?? "#64748b") + "22" }}>{c.emoji}</span>
          <span className="set-main"><span>{c.name}</span><span className="muted ssub">{uses(usage?.cat.get(c.id))}</span></span>
          {c.countsAs === "investment" && <span className="badge part">Investment</span>}
          <Icon n="right" className="chev" />
        </button>))}
    </div>);
  return (
    <div className="list set-list">
      {group("spend", "Spending")}
      {group("income", "Income")}
      {archived.length > 0 && <div className="set-group">
        <button className="set-group-h toggle" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}><span>Archived · {archived.length}</span><Icon n="down" className="chev" /></button>
        {showArchived && archived.map((c) => (
          <button key={c.id} className="set-row muted" onClick={() => setEdit({ cat: c, kind: c.kind })}>
            <span className="set-ic">{c.emoji}</span><span className="set-main"><span>{c.name}</span><span className="ssub">{uses(usage?.cat.get(c.id))}</span></span><Icon n="right" className="chev" /></button>))}
      </div>}
      {edit && <CategoryEditor cat={edit.cat} kind={edit.kind} onClose={() => setEdit(null)} />}
    </div>
  );
}

function ItemEditor({ kind, item, onClose }: { kind: "account" | "means"; item?: { id: string; name: string; color?: string; archived?: boolean }; onClose: () => void }) {
  const accounts = useAccounts(true);
  const allMeans = useMeansList(true);
  const means = allMeans.filter((m) => !m.archived);
  const usage = useUsage();
  const list = kind === "account" ? accounts : allMeans;
  const [name, setName] = useState(item?.name ?? "");
  const [color, setColor] = useState(item?.color ?? COLORS[list.length % COLORS.length]);
  const [into, setInto] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const noun = kind === "account" ? "account" : "means";
  const used = item ? (kind === "account" ? usage?.acct.get(item.id) : usage?.means.get(item.name.toLowerCase())) ?? 0 : 0;
  async function submit() {
    const n = name.trim();
    if (!n) return setErr(`Give the ${noun} a name.`);
    if (list.some((a) => a.id !== item?.id && a.name.toLowerCase() === n.toLowerCase())) return setErr(`There is already ${kind === "account" ? "an account" : "a means"} called “${n}”.`);
    if (!item) await create(kind, kind === "account" ? { name: n, label: n, color, archived: false, sort: list.length } : { name: n, archived: false, sort: list.length });
    else {
      await save(kind, item.id, kind === "account" ? { name: n, label: n, color } : { name: n });
      if (kind === "means" && n !== item.name) for (const e of await db.entry.toArray()) if (e.means === item.name) await save("entry", e.id, { means: n });
    }
    onClose();
  }
  async function merge() {
    const to = means.find((m) => m.id === into);
    if (!item || !to) return;
    if (!(await confirmDialog(`Merge “${item.name}” into “${to.name}”?`, `${uses(used)} change to “${to.name}”, and “${item.name}” is removed from the list.`, "Merge"))) return;
    for (const e of await db.entry.toArray()) if (e.means === item.name) await save("entry", e.id, { means: to.name });
    await save("means", item.id, { deletedAt: new Date().toISOString() });
    onClose();
  }
  return (
    <Sheet label={item ? `Edit ${noun}` : `New ${noun}`} onClose={onClose}>
      <div className="tag-ed">
        <div className="phead left"><b>{item ? `Edit ${noun}` : kind === "account" ? "New account" : "New means"}</b></div>
        <div className="field"><label htmlFor="iname">Name</label><input id="iname" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} placeholder={kind === "account" ? "e.g. HDFC" : "e.g. Credit card"} /></div>
        {item && kind === "means" && name.trim() !== item.name && used > 0 && <div className="muted te-note">Renaming also changes it on {uses(used)}.</div>}
        {kind === "account" && <div className="te-sec"><div className="te-lbl">Colour</div>
          <div className="te-swatches" role="radiogroup" aria-label="Colour">{COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-label={`Colour ${c}`} aria-checked={c === color} className={`te-color ${c === color ? "on" : ""}`} onClick={() => setColor(c)} style={{ background: c }} />))}</div></div>}
        {err && <div className="err-text" role="alert">{err}</div>}
        <button className="save" onClick={() => void submit()}>{item ? "Save" : `Add ${noun}`}</button>
        {item && kind === "means" && means.length > 1 && <div className="te-sec"><div className="te-lbl">Merge into another means <span className="muted">· for duplicate spellings</span></div>
          <div className="te-merge"><Select label="Merge into" value={into} onChange={setInto} placeholder="Choose the one to keep"
            options={means.filter((m) => m.id !== item.id).map((m) => ({ value: m.id, label: m.name }))} />
            <button className="btn-s" disabled={!into} onClick={() => void merge()}>Merge</button></div></div>}
        {item && <div className="te-danger">
          <button className="danger" onClick={async () => { await save(kind, item.id, { archived: !item.archived }); onClose(); }}>{item.archived ? "Restore" : "Archive"}</button>
          <span className="muted">{item.archived ? "Brings it back to the lists." : `Hides it from the entry form.${used ? ` Its ${uses(used)} keep it.` : ""}${kind === "account" && used ? " An account in use can't be deleted." : ""}`}</span></div>}
      </div>
    </Sheet>
  );
}

function ListEditor({ kind }: { kind: "account" | "means" }) {
  const accounts = useAccounts(true);
  const means = useMeansList(true);
  const usage = useUsage();
  const items: { id: string; name: string; color?: string; archived?: boolean }[] = kind === "account" ? accounts : means;
  const [edit, setEdit] = useState<{ item?: typeof items[number] } | null>(null);
  const count = (a: typeof items[number]) => (kind === "account" ? usage?.acct.get(a.id) : usage?.means.get(a.name.toLowerCase()));
  return (
    <div className="list set-list">
      <div className="set-group">
        <div className="set-group-h"><span>{items.length ? `${items.length} ${kind === "account" ? (items.length === 1 ? "account" : "accounts") : "means"}` : "None yet"}</span>
          <button className="link" onClick={() => setEdit({})}><Icon n="plus" />Add</button></div>
        {items.map((a) => (
          <button key={a.id} className={`set-row ${a.archived ? "muted" : ""}`} onClick={() => setEdit({ item: a })}>
            {kind === "account" ? <span className="set-ic"><span className="sw" style={{ background: a.color ?? "#64748b" }} /></span> : <span className="set-ic"><Icon n="card" /></span>}
            <span className="set-main"><span>{a.name}</span><span className="muted ssub">{uses(count(a))}</span></span>
            {a.archived && <span className="badge">Archived</span>}
            <Icon n="right" className="chev" />
          </button>))}
      </div>
      {edit && <ItemEditor kind={kind} item={edit.item} onClose={() => setEdit(null)} />}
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

export function SettingsPage({ onSync, onLogout }: { onSync: () => void; onLogout: () => void }) {
  const sync = useSync();
  const cats = useCategories(true);
  const accounts = useAccounts(true);
  const means = useMeansList();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const section = (id: string, title: string, sub: string, icon: string, count: number | null, body: React.ReactNode) => (
    <div className="set-sec" key={id}>
      <button className="set-sec-h" aria-expanded={open.has(id)} onClick={() => toggle(id)}>
        <span className="si"><Icon n={icon} /></span>
        <span className="set-main"><span>{title}</span><span className="muted ssub">{sub}</span></span>
        {count !== null && <span className="muted set-count">{count}</span>}
        <Icon n="down" className="chev" />
      </button>
      {open.has(id) && <div className="set-sec-b">{body}</div>}
    </div>);
  return (
    <>
      <div className="sgroup"><h4>Appearance</h4><div className="card"><ThemeSwitch />
        <p className="muted ssub" style={{ margin: "10px 2px 0" }}>System follows your phone or computer. Saved on this device.</p></div></div>
      <div className="sgroup"><h4>Lists</h4><div className="list">
        {section("categories", "Categories", "What each entry is for; which count as investments", "folder", cats.filter((c) => !c.archived).length, <Categories />)}
        {section("accounts", "Accounts", "The bank accounts entries can use", "bank", accounts.filter((a) => !a.archived).length, <ListEditor kind="account" />)}
        {section("means", "Means", "How you paid: Gpay, net banking, card…", "card", means.length, <ListEditor kind="means" />)}
      </div></div>
      <div className="sgroup"><h4>Notifications</h4><div className="list">
        {section("notifications", "In-app notifications", "Which events appear in the bell, and when", "bell", null, <NotificationSettings />)}
      </div></div>
      <div className="sgroup"><h4>Offline safety</h4><Backup /></div>
      <div className="sgroup"><h4>Data and sync</h4><div className="list">
        <Row icon="cloud" title="Sync and devices" sub={sync.pending ? `${sync.pending} change${sync.pending === 1 ? "" : "s"} waiting to sync` : "Everything is synced"} onClick={onSync} />
        <Row icon="download" title="Export to Excel (.xlsx)" sub="Monthly tabs in your sheet's layout, with total formulas" onClick={() => { location.href = "/api/export.xlsx"; }} />
        <Row icon="logout" title="Sign out" sub="Data on this device is kept" onClick={onLogout} />
      </div></div>
    </>
  );
}
