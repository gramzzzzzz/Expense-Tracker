import { useRef, useState } from "react";
import { norm, suggestParty } from "../logic/autocomplete";
import { usePartyIndex } from "../data/partyIndex";
import { inr } from "../logic/money";
import { computeSplit, isMe, type SplitMode, type SplitPerson } from "../logic/split";
import { Avatar } from "./Avatar";
import { DatePicker } from "./DatePicker";
import { Icon } from "./Icon";
import { Check } from "./Select";

export interface SplitState { mode: SplitMode; includeMe: boolean; people: SplitPerson[]; date: string }
export const emptySplit = (): SplitState => ({ mode: "equal", includeMe: true, people: [], date: "" });

const PALETTE = ["#4b45d6", "#0f766e", "#c026d3", "#ea580c", "#2563eb", "#16a34a", "#db2777", "#a16207"];

/**
 * Split an expense with people, like a Gpay split: add people, split equally (with or without me) or type each amount.
 * Each person becomes an "owed to me" expected item linked to the entry. `locked` holds what each existing item has already been paid back.
 */
export function SplitEditor({ total, value, onChange, onRemove, locked, payer }: {
  total: number | null; value: SplitState; onChange: (s: SplitState) => void; onRemove: () => void;
  locked: Map<string, number>; payer: string;
}) {
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const [active, setActive] = useState(0);
  const [moved, setMoved] = useState(false); // Enter adds the typed name unless you arrowed to a suggestion
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const r = computeSplit(total, value.people, value.mode, value.includeMe);
  const set = (p: Partial<SplitState>) => onChange({ ...value, ...p });

  // Same name list and matching as the To/From box and the Expected form.
  const index = usePartyIndex();
  const inSplit = new Set(value.people.map((p) => norm(p.name)));
  const quick = suggestParty(index, "").map((s) => s.label).filter((n) => !inSplit.has(norm(n)));
  const sugg = focus && q.trim() ? suggestParty(index, q).map((s) => s.label).filter((n) => !inSplit.has(norm(n))) : [];

  const addPerson = (name: string) => {
    const n = name.trim().replace(/,$/, "").trim();
    if (!n || inSplit.has(norm(n))) { setQ(""); setNote(n ? `${n} is already in the split.` : null); return; }
    if (isMe(n)) { setQ(""); setNote("You're already part of the split. Use “Include me” instead of adding yourself."); return; }
    setNote(null);
    set({ people: [...value.people, { name: n, amount: "" }] });
    setQ(""); setActive(0);
    input.current?.focus();
  };
  const removePerson = (i: number) => set({ people: value.people.filter((_, j) => j !== i) });
  const setAmount = (i: number, amount: string) => set({ people: value.people.map((p, j) => (j === i ? { ...p, amount } : p)) });
  const back = r.shares.reduce((a, b) => a + b, 0);
  const n = value.people.length;

  return (
    <div className="split" role="group" aria-label="Split this expense">
      <div className="split-head">
        <div><b>Split this expense</b><div className="muted ssub">Each person gets an “owed to me” item in Expected. Paybacks settle it.</div></div>
        <button type="button" className="iconbtn sm" aria-label="Remove split" onClick={onRemove}><Icon n="x" /></button>
      </div>

      <div className="split-people">
        <div className="split-input">
          <Icon n="plus" />
          <input ref={input} aria-label="Add a person" placeholder={n ? "Add another person" : "Add people: type a name, press Enter"} value={q}
            onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
            onChange={(e) => { const v = e.target.value; if (v.endsWith(",")) addPerson(v); else { setQ(v); setActive(0); setMoved(false); } }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && sugg.length) { e.preventDefault(); setMoved(true); setActive((a) => Math.min(a + 1, sugg.length - 1)); }
              else if (e.key === "ArrowUp" && sugg.length) { e.preventDefault(); setMoved(true); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); if (q.trim()) addPerson(moved && sugg[active] ? sugg[active] : sugg.find((n) => norm(n) === norm(q)) ?? q); else if (sugg[active]) addPerson(sugg[active]); }
              else if (e.key === "Backspace" && !q && n && !locked.get(value.people[n - 1].id ?? "")) removePerson(n - 1);
            }} />
        </div>
        {!q.trim() && quick.length > 0 && <div className="split-quick" aria-label="Recent people">{quick.map((n) => (
          <button type="button" key={n} className="pill" onClick={() => addPerson(n)}><Icon n="plus" className="tiny" />{n}</button>))}</div>}
        {(sugg.length > 0 || (focus && q.trim())) && <div className="split-sugg" role="listbox" aria-label="People">
          {sugg.map((s, i) => <div key={s} role="option" aria-selected={i === active} className={`opt ${i === active ? "on" : ""}`} onMouseDown={(e) => { e.preventDefault(); addPerson(s); }}>
            <Avatar name={s} /><div>{s}</div><div className="r">add</div></div>)}
          {q.trim() && !index.some((k) => k.key === norm(q)) && <div className="opt new" onMouseDown={(e) => { e.preventDefault(); addPerson(q); }}><Icon n="plus" /><div>Add “{q.trim()}”</div></div>}
        </div>}
      </div>

      {n > 0 && <>
        <div className="seg split-mode" role="radiogroup" aria-label="How to split">
          <button type="button" role="radio" aria-checked={value.mode === "equal"} className={value.mode === "equal" ? "on" : ""} onClick={() => set({ mode: "equal" })}>Split equally</button>
          <button type="button" role="radio" aria-checked={value.mode === "exact"} className={value.mode === "exact" ? "on" : ""}
            onClick={() => set({ mode: "exact", people: value.people.map((p, i) => ({ ...p, amount: p.amount || (r.shares[i] ? (r.shares[i] / 100).toFixed(2).replace(/\.00$/, "") : "") })) })}>Enter amounts</button>
        </div>

        <div className="split-rows">
          {value.mode === "equal" && <div className="split-row me">
            <span className="split-sw" style={{ background: "var(--faint)" }} />
            <div className="av me">Me</div>
            <div className="split-name">{payer ? "You (paid)" : "You"}<div className="muted ssub">{value.includeMe ? "Your share" : "Not sharing the cost"}</div></div>
            <span className="num split-amt">{value.includeMe ? inr(r.mine) : "—"}</span>
            <span className="split-x" />
          </div>}
          {value.people.map((p, i) => {
            const paid = p.id ? locked.get(p.id) ?? 0 : 0;
            return (
              <div className="split-row" key={p.id ?? p.name}>
                <span className="split-sw" style={{ background: PALETTE[i % PALETTE.length] }} />
                <Avatar name={p.name} />
                <div className="split-name">{p.name}{paid > 0 && <div className="ssub in-text">{inr(paid)} paid back</div>}</div>
                {value.mode === "equal" ? <span className="num split-amt">{r.shares[i] ? inr(r.shares[i]) : "—"}</span>
                  : <label className="split-amt-in"><span>₹</span><input inputMode="decimal" aria-label={`Amount for ${p.name}`} placeholder="0" value={p.amount}
                      onChange={(e) => setAmount(i, e.target.value.replace(/[^\d.,]/g, ""))} /></label>}
                {paid > 0 ? <span className="split-x" title="Has paybacks; remove those first"><Icon n="check" /></span>
                  : <button type="button" className="split-x" aria-label={`Remove ${p.name}`} onClick={() => removePerson(i)}><Icon n="x" /></button>}
              </div>);
          })}
        </div>

        {value.mode === "equal" ? <div className="split-me"><Check checked={value.includeMe} onChange={(v) => set({ includeMe: v })}>Include me in the split</Check></div>
          : <div className="split-me muted ssub">{r.mine >= 0 && total ? <>Your share is what's left: <b className="num">{inr(Math.max(0, r.mine))}</b></> : null}</div>}

        {total ? <div className="split-bar" aria-hidden>
          {value.includeMe || value.mode === "exact" ? <span style={{ flex: Math.max(0, r.mine), background: "var(--faint)" }} /> : null}
          {r.shares.map((s, i) => <span key={i} style={{ flex: Math.max(0, s), background: PALETTE[i % PALETTE.length] }} />)}
        </div> : null}
        <div className="split-sum">
          {total ? <><span>You paid <b className="num">{inr(total)}</b></span><span><b className="num in-text">{inr(Math.max(0, back))}</b> coming back from {n} {n === 1 ? "person" : "people"}</span></> : null}
        </div>
        {[...locked.values()].some((v) => v > 0) && value.mode === "equal" && <div className="muted ssub">Amounts can't go below what someone has already paid back.</div>}

        <div className="split-date"><span className="muted">Expect it back by</span>
          <DatePicker label="Expected back by" value={value.date} onChange={(d) => set({ date: d })} /></div>
      </>}
      {note && <div className="err-text" role="status">{note}</div>}
      {r.error && n > 0 && <div className="err-text">{r.error}</div>}
    </div>
  );
}
