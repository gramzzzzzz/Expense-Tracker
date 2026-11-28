import { useState } from "react";
import type { Tag } from "../data/db";
import { useAccounts, useCategories } from "../data/hooks";
import { create, remove, save } from "../data/repo";
import { COMMON } from "../logic/currency";
import { parseAmount, paiseToInput } from "../logic/money";
import { TAG_COLORS, TAG_EMOJI } from "../logic/tags";
import { Sheet } from "./Sheet";

export function TagEditor({ tag, onClose, onSaved }: { tag?: Tag; onClose: () => void; onSaved?: (id: string) => void }) {
  const accounts = useAccounts();
  const cats = useCategories().filter((c) => c.kind === "spend");
  const [name, setName] = useState(tag?.name ?? "");
  const [kind, setKind] = useState<NonNullable<Tag["kind"]>>(tag?.kind ?? "trip");
  const [emoji, setEmoji] = useState(tag?.emoji ?? TAG_EMOJI.trip);
  const [color, setColor] = useState(tag?.color ?? TAG_COLORS[0]);
  const [start, setStart] = useState(tag?.startDate ?? "");
  const [end, setEnd] = useState(tag?.endDate ?? "");
  const [mode, setMode] = useState<NonNullable<Tag["activeMode"]>>(tag?.activeMode ?? "off");
  const [pinned, setPinned] = useState(!!tag?.pinned);
  const [budget, setBudget] = useState(tag?.budgetPaise ? paiseToInput(tag.budgetPaise) : "");
  const [desc, setDesc] = useState(tag?.description ?? "");
  const d = tag?.defaults ?? {};
  const [cur, setCur] = useState(d.currency ?? "");
  const [means, setMeans] = useState(d.means ?? "");
  const [acct, setAcct] = useState(d.accountId ?? "");
  const [cat, setCat] = useState(d.categoryId ?? "");
  const [rate, setRate] = useState(d.fixedRate ?? "");
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    if (!name.trim()) return setErr("Give the tag a name.");
    if (end && start && end < start) return setErr("The end date is before the start date.");
    if (mode === "dates" && !start) return setErr("Set a start date, or choose another way to apply the tag.");
    if (rate && !(Number(rate) > 0)) return setErr("The fixed rate must be a positive number.");
    const defaults: Record<string, string> = {};
    if (cur) defaults.currency = cur;
    if (means.trim()) defaults.means = means.trim();
    if (acct) defaults.accountId = acct;
    if (cat) defaults.categoryId = cat;
    if (rate && cur && cur !== "INR") defaults.fixedRate = rate;
    const data = { name: name.trim(), kind, emoji, color, startDate: start || null, endDate: end || null, activeMode: mode,
      budgetPaise: budget ? parseAmount(budget) : null, description: desc.trim(), archived: tag?.archived ?? false, pinned, defaults };
    const id = tag ? tag.id : await create("tag", data);
    if (tag) await save("tag", id, data);
    onSaved?.(id);
    onClose();
  }
  const inp = { border: "1px solid var(--border)", borderRadius: 10, padding: "7px 9px", background: "var(--surface)", width: "100%" } as const;
  return (
    <Sheet label={tag ? "Edit tag" : "New tag"} onClose={onClose}>
      <div className="phead left"><b>{tag ? "Edit tag" : "New tag"}</b></div>
      <div className="field"><label htmlFor="tname">Name</label><input id="tname" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Goa trip" /></div>
      <div className="rowline" role="radiogroup" aria-label="Kind">
        {(["trip", "event", "project", "other"] as const).map((k) => (
          <button key={k} role="radio" aria-checked={kind === k} className={`pill ${kind === k ? "on" : ""}`}
            onClick={() => { setKind(k); if (Object.values(TAG_EMOJI).includes(emoji)) setEmoji(TAG_EMOJI[k]); }}>{TAG_EMOJI[k]} {k[0].toUpperCase() + k.slice(1)}</button>))}
      </div>
      <div className="two">
        <div className="field"><label htmlFor="temoji">Emoji</label><input id="temoji" value={emoji} maxLength={4} onChange={(e) => setEmoji(e.target.value)} /></div>
        <div className="field"><label>Colour</label><div className="catrow">{TAG_COLORS.map((c) => (
          <button key={c} aria-label={`Colour ${c}`} aria-pressed={c === color} onClick={() => setColor(c)}
            style={{ width: 22, height: 22, borderRadius: 7, background: c, outline: c === color ? "2px solid var(--text)" : "none", outlineOffset: 2, flex: "none" }} />))}</div></div>
      </div>
      <div className="two">
        <div className="field"><label htmlFor="tstart">Starts</label><input id="tstart" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
        <div className="field"><label htmlFor="tend">Ends</label><input id="tend" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
      </div>
      <div className="field"><label>Add this tag to new entries</label>
        <div className="seg" role="radiogroup" aria-label="Apply to new entries">
          {([["off", "Only when I pick it"], ["dates", "Between its dates"], ["on", "Always, until I turn it off"]] as const).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={mode === v} className={mode === v ? "on" : ""} onClick={() => setMode(v)} style={{ fontSize: 12.5 }}>{l}</button>))}
        </div></div>
      <div className="field"><label>Defaults for new entries with this tag <span className="muted" style={{ fontWeight: 400 }}>· optional</span></label>
        <div className="two">
          <select aria-label="Default currency" value={cur} onChange={(e) => setCur(e.target.value)} style={inp}><option value="">Currency: as usual</option>{COMMON.map((c) => <option key={c}>{c}</option>)}</select>
          <input aria-label="Default means" placeholder="Means, e.g. Gpay" value={means} onChange={(e) => setMeans(e.target.value)} style={inp} />
          <select aria-label="Default account" value={acct} onChange={(e) => setAcct(e.target.value)} style={inp}><option value="">Account: as usual</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <select aria-label="Default category" value={cat} onChange={(e) => setCat(e.target.value)} style={inp}><option value="">Category: as usual</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}</select>
        </div>
        {cur && cur !== "INR" && <input aria-label="Fixed rate" placeholder={`Fixed rate: ₹ per 1 ${cur} (optional, e.g. forex counter rate)`} value={rate} onChange={(e) => setRate(e.target.value)} style={{ ...inp, marginTop: 8 }} />}
        <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Changing defaults never changes existing entries.</div>
      </div>
      <div className="two">
        <div className="field"><label htmlFor="tbudget">Budget (₹)</label><input id="tbudget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Optional" /></div>
        <div className="field"><label htmlFor="tdesc">Description</label><input id="tdesc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Optional" /></div>
      </div>
      <label className="acct-row" style={{ padding: "10px 2px" }}><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        <span>📌 Pin: keep it at the top of Tags, in the sidebar and one tap away when adding an entry</span></label>
      {err && <div className="err-text" role="alert">{err}</div>}
      <button className="save" onClick={() => void submit()}>{tag ? "Save tag" : "Create tag"}</button>
      {tag && <div className="row-actions">
        <button onClick={async () => { await save("tag", tag.id, { archived: !tag.archived, activeMode: "off" }); onClose(); }}>{tag.archived ? "Unarchive" : "Archive"}</button>
        <button className="danger" onClick={async () => { await remove("tag", tag.id); onClose(); }}>Delete tag</button></div>}
      {tag && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Deleting a tag removes it from entries; the entries stay.</div>}
    </Sheet>
  );
}
