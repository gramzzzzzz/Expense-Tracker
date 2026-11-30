import { useState } from "react";
import type { Tag } from "../data/db";
import { useAccounts, useCategories } from "../data/hooks";
import { create, remove, save } from "../data/repo";
import { CurrencyPicker } from "./CurrencyPicker";
import { DatePicker } from "./DatePicker";
import { parseAmount, paiseToInput } from "../logic/money";
import { TAG_COLORS, TAG_EMOJI } from "../logic/tags";
import { Sheet } from "./Sheet";
import { Check, Select } from "./Select";

export function TagEditor({ tag, onClose, onSaved }: { tag?: Tag; onClose: () => void; onSaved?: (id: string) => void }) {
  const accounts = useAccounts();
  const cats = useCategories().filter((c) => c.kind === "spend");
  const [name, setName] = useState(tag?.name ?? "");
  const [emoji, setEmoji] = useState(tag?.emoji ?? TAG_EMOJI[0]);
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
    const data = { name: name.trim(), emoji, color, startDate: start || null, endDate: end || null, activeMode: mode,
      budgetPaise: budget ? parseAmount(budget) : null, description: desc.trim(), pinned, defaults };
    const id = tag ? tag.id : await create("tag", data);
    if (tag) await save("tag", id, data);
    onSaved?.(id);
    onClose();
  }
  return (
    <Sheet label={tag ? "Edit tag" : "New tag"} onClose={onClose}>
      <div className="tag-ed">
      <div className="phead left"><b>{tag ? "Edit tag" : "New tag"}</b></div>
      <div className="tag-ed-name">
        <span className="tag-ed-preview" style={{ background: color }} aria-hidden>{emoji}</span>
        <div className="field grow"><label htmlFor="tname">Name</label><input id="tname" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Goa trip" /></div>
      </div>
      <div className="te-sec"><div className="te-lbl">Icon</div>
        <div className="te-swatches" role="radiogroup" aria-label="Icon">{TAG_EMOJI.map((em) => (
          <button key={em} type="button" role="radio" aria-checked={em === emoji} className={`te-emoji ${em === emoji ? "on" : ""}`} onClick={() => setEmoji(em)}>{em}</button>))}</div></div>
      <div className="te-sec"><div className="te-lbl">Colour</div>
        <div className="te-swatches" role="radiogroup" aria-label="Colour">{TAG_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-label={`Colour ${c}`} aria-checked={c === color} className={`te-color ${c === color ? "on" : ""}`} onClick={() => setColor(c)} style={{ background: c }} />))}</div></div>
      <div className="te-sec te-defs">
        <div className="te-def"><span>Starts</span><DatePicker label="Starts" value={start} onChange={setStart} noneLabel="No start date" quick={false} /></div>
        <div className="te-def"><span>Ends</span><DatePicker label="Ends" value={end} onChange={setEnd} noneLabel="No end date" quick={false} /></div>
      </div>
      <div className="te-sec"><div className="te-lbl">Add this tag to new entries</div>
        <div className="te-radios" role="radiogroup" aria-label="Apply to new entries">
          {([["off", "Only when I pick it"], ["dates", "Automatically between its dates"], ["on", "Always, until I turn it off"]] as const).map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={mode === v} className={`te-radio ${mode === v ? "on" : ""}`} onClick={() => setMode(v)}><i />{l}</button>))}
        </div></div>
      <div className="te-sec"><div className="te-lbl">Defaults for new entries with this tag <span className="muted">· optional</span></div>
        <div className="te-defs">
          <div className="te-def"><span>Currency</span><CurrencyPicker label="Default currency" value={cur} onChange={setCur} allowNone noneLabel="As usual" /></div>
          <div className="te-def"><span>Means</span><input className="te-input" aria-label="Default means" placeholder="e.g. Gpay" value={means} onChange={(e) => setMeans(e.target.value)} /></div>
          <div className="te-def"><span>Account</span><Select label="Default account" value={acct} onChange={setAcct} options={[{ value: "", label: "As usual" }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} /></div>
          <div className="te-def"><span>Category</span><Select label="Default category" value={cat} onChange={setCat} options={[{ value: "", label: "As usual" }, ...cats.map((c) => ({ value: c.id, label: `${c.emoji ?? ""} ${c.name}`, text: c.name }))]} /></div>
          {cur && cur !== "INR" && <div className="te-def wide"><span>Fixed rate</span><input className="te-input" aria-label="Fixed rate" inputMode="decimal" placeholder={`₹ per 1 ${cur}, e.g. forex counter rate`} value={rate} onChange={(e) => setRate(e.target.value)} /></div>}
        </div>
        <div className="muted te-note">Changing defaults never changes existing entries.</div>
      </div>
      <div className="two">
        <div className="field"><label htmlFor="tbudget">Budget (₹)</label><input id="tbudget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Optional" /></div>
        <div className="field"><label htmlFor="tdesc">Description</label><input id="tdesc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Optional" /></div>
      </div>
      <div className="te-pin"><Check checked={pinned} onChange={setPinned}>Pin this tag <span className="muted">· top of Tags, in the sidebar, one tap away when adding</span></Check></div>
      {err && <div className="err-text" role="alert">{err}</div>}
      <button className="save" onClick={() => void submit()}>{tag ? "Save tag" : "Create tag"}</button>
      {tag && <div className="te-danger">
        <button className="danger" onClick={async () => { await remove("tag", tag.id); onClose(); }}>Delete tag</button>
        <span className="muted">Removes it from entries; the entries stay.</span></div>}
      </div>
    </Sheet>
  );
}
