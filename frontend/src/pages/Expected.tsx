import { useMemo, useState } from "react";
import { Amt } from "../components/Amt";
import type { Expected, Tag } from "../data/db";
import { useAllEntries, useExpected, useLinkMap, useSettlements, useTags } from "../data/hooks";
import { create, remove, save, setLinks } from "../data/repo";
import { buildIndex, suggest } from "../logic/autocomplete";
import { dayLabel, isoDate, today } from "../logic/dates";
import { isOpen, view, type ExpView } from "../logic/expected";
import { inr, paiseToInput, parseAmount } from "../logic/money";
import { Avatar } from "../components/Avatar";
import { TagPill } from "../components/EntryRow";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { ask } from "../components/Dialog";
import type { Preset } from "../components/EntryForm";

type Filter = "open" | "in" | "out" | "settled";

export function ExpectedPage({ onSettle }: { onSettle: (p: Preset) => void }) {
  const items = useExpected();
  const settlements = useSettlements();
  const links = useLinkMap("expectedTag");
  const tags = useTags();
  const [filter, setFilter] = useState<Filter>("open");
  const [form, setForm] = useState<{ item?: Expected } | null>(null);
  const now = today();
  const all = useMemo(() => view(items, settlements, now), [items, settlements, now]);
  const open = all.filter(isOpen);
  const sumIn = open.filter((e) => e.direction === "in").reduce((s, e) => s + e.remaining, 0);
  const sumOut = open.filter((e) => e.direction === "out").reduce((s, e) => s + e.remaining, 0);
  const overdue = open.filter((e) => e.overdue).length;
  const shown = all.filter((e) => filter === "settled" ? !isOpen(e) : isOpen(e) && (filter === "open" || e.direction === filter))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.expectedDate ?? "9999").localeCompare(b.expectedDate ?? "9999"));
  const tagsOf = (id: string) => (links.get(id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const row = (e: ExpView) => {
    const badge = e.status === "written-off" ? <span className="badge">Written off</span>
      : e.status === "settled" ? <span className="badge">Settled</span>
      : e.status === "partial" ? <span className="badge part"><Amt v={e.settled} className="" /> of <Amt v={e.amountPaise} className="" /></span>
      : e.overdue ? <span className="badge late">Overdue · {dayLabel(e.expectedDate!).replace(/^\w+ /, "")}</span>
      : e.expectedDate ? <span className="badge">By {dayLabel(e.expectedDate).replace(/^\w+ /, "")}</span> : <span className="badge">No date</span>;
    return (
      <div className="exp" key={e.id}>
        <Avatar name={e.party} />
        <div style={{ minWidth: 0 }} role="button" tabIndex={0} onClick={() => setForm({ item: e })} onKeyDown={(k) => k.key === "Enter" && setForm({ item: e })}>
          <div className="t" style={{ fontWeight: 550 }}>{e.party}</div>
          <div className="s muted" style={{ fontSize: 13, display: "flex", gap: 6, flexWrap: "wrap" }}>{tagsOf(e.id).map((t) => <TagPill key={t.id} t={t} />)}{e.comments}</div>
          <div style={{ marginTop: 6 }}>{badge}</div>
          {e.status === "partial" && <div className="prog"><span style={{ width: `${(e.settled / e.amountPaise) * 100}%` }} /></div>}
        </div>
        <div style={{ textAlign: "right" }}>
          <div className={`amt num ${e.direction === "in" ? "in" : ""}`}>{e.direction === "in" ? "+" : "−"}{inr(isOpen(e) ? e.remaining : e.amountPaise)}</div>
          {isOpen(e) && <button className="btn-s" style={{ marginTop: 6 }} onClick={() => onSettle({
            type: e.direction === "in" ? "Incoming" : "Outgoing", party: e.party, amountPaise: e.remaining,
            tagIds: links.get(e.id) ?? [], settleIds: [e.id] })}>{e.direction === "in" ? "Received" : "Paid"}</button>}
        </div>
      </div>);
  };
  return (
    <>
      <section className="summary"><div><div className="label">Coming back to you</div><div className="big num" style={{ color: "var(--in)" }}>{inr(sumIn)}</div></div>
        <div className="row"><div className="stat"><span className="label">You owe</span><b><Amt v={sumOut} /></b></div>
          <div className="stat"><span className="label">Overdue</span><b className="num" style={{ color: overdue ? "var(--danger)" : undefined }}>{overdue}</b></div>
          <div className="stat"><span className="label">Open</span><b className="num">{open.length}</b></div></div></section>
      <div className="chips">{([["open", "Open"], ["in", "Owed to me"], ["out", "I owe"], ["settled", "Settled"]] as [Filter, string][]).map(([f, l]) =>
        <button key={f} className={`chip ${filter === f ? "on" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{l}</button>)}</div>
      <button className="save" onClick={() => setForm({})}><Icon n="plus" /> Expect money</button>
      {!shown.length && <div className="empty">{filter === "settled" ? "Nothing settled yet." : "Nothing expected. Add a refund or a friend's repayment you're waiting for."}</div>}
      {shown.length > 0 && <div className="list" style={{ marginTop: 12 }}>{shown.map(row)}</div>}
      {form && <ExpectedForm item={form.item} onClose={() => setForm(null)} />}
    </>
  );
}

export function ExpectedForm({ item, onClose }: { item?: Expected; onClose: () => void }) {
  const entries = useAllEntries();
  const tags = useTags(false);
  const links = useLinkMap("expectedTag");
  const [dir, setDir] = useState<"in" | "out">(item?.direction ?? "in");
  const [party, setParty] = useState(item?.party ?? "");
  const [amount, setAmount] = useState(item ? paiseToInput(item.amountPaise) : "");
  const [date, setDate] = useState(item?.expectedDate ?? "");
  const [comments, setComments] = useState(item?.comments ?? "");
  const [tagIds, setTagIds] = useState<string[]>(item ? links.get(item.id) ?? [] : []);
  const [err, setErr] = useState<string | null>(null);
  const [focus, setFocus] = useState(false);
  const idx = useMemo(() => buildIndex(entries, "party"), [entries]);
  const sugg = focus ? suggest(idx, party).slice(0, 4) : [];
  const plus = (days: number) => isoDate(new Date(Date.now() + days * 864e5));
  const eom = () => { const d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
  async function submit() {
    const p = parseAmount(amount);
    if (!party.trim()) return setErr("Who is it from?");
    if (!p) return setErr("Enter an amount greater than 0.");
    const data = { direction: dir, party: party.trim(), amountPaise: p, currency: "INR", expectedDate: date || null, comments: comments.trim() };
    const id = item ? item.id : await create("expected", data);
    if (item) await save("expected", id, data);
    await setLinks("expectedTag", id, tagIds);
    onClose();
  }
  return (
    <Sheet label={item ? "Edit expected money" : "Expect money"} onClose={onClose}>
      <div className="seg" role="radiogroup" aria-label="Direction" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <button role="radio" aria-checked={dir === "in"} className={`${dir === "in" ? "on in" : ""}`} onClick={() => setDir("in")}>Owed to me</button>
        <button role="radio" aria-checked={dir === "out"} className={dir === "out" ? "on" : ""} onClick={() => setDir("out")}>I owe</button>
      </div>
      <label className="amount"><span className="cur">₹</span><input autoFocus inputMode="decimal" placeholder="0" aria-label="Amount" className="num" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))} /></label>
      <div className="field"><label htmlFor="eparty">{dir === "in" ? "From" : "To"}</label>
        <input id="eparty" autoComplete="off" value={party} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)} onChange={(e) => setParty(e.target.value)} placeholder="Who?" /></div>
      {sugg.length > 0 && <div className="sugg">{sugg.map((s) => <div key={s.key} className="opt" onMouseDown={(e) => { e.preventDefault(); setParty(s.label); setFocus(false); }}><Avatar name={s.label} /><div>{s.label}</div><div /></div>)}</div>}
      <div className="field"><label>Expected by <span className="muted" style={{ fontWeight: 400 }}>· optional</span></label>
        <div className="catrow">
          <button className={`pill ${!date ? "on" : ""}`} onClick={() => setDate("")}>No date</button>
          <button className={`pill ${date === plus(7) ? "on" : ""}`} onClick={() => setDate(plus(7))}>Next week</button>
          <button className={`pill ${date === eom() ? "on" : ""}`} onClick={() => setDate(eom())}>End of month</button>
          <label className="pill" style={{ position: "relative" }}>{date && date !== plus(7) && date !== eom() ? dayLabel(date) : "Pick date"}
            <input type="date" aria-label="Expected date" value={date} onChange={(e) => setDate(e.target.value)} style={{ position: "absolute", inset: 0, opacity: 0 }} /></label>
        </div></div>
      <div className="field"><label htmlFor="ecomm">Comments</label><input id="ecomm" value={comments} onChange={(e) => setComments(e.target.value)} placeholder="What is it for?" /></div>
      {tags.length > 0 && <div className="rowline" style={{ flexWrap: "wrap" }} aria-label="Tags">{tags.map((t) => {
        const on = tagIds.includes(t.id);
        return <button key={t.id} className={`pill ${on ? "on" : ""}`} style={on ? { background: t.color, color: "#fff" } : undefined} aria-pressed={on}
          onClick={() => setTagIds(on ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id])}>{t.emoji} {t.name}</button>;
      })}</div>}
      {err && <div className="err-text" role="alert">{err}</div>}
      <button className="save" onClick={() => void submit()}>{item ? "Save" : "Add"}</button>
      {item && <div className="row-actions">
        {!item.writtenOffAt ? <button onClick={async () => { const r = await ask({ title: "Write this off?", body: "It stops counting as expected money. Add a reason if you like.", input: "", placeholder: "Reason (optional)", ok: "Write off", danger: true }); if (r !== null) { await save("expected", item.id, { writtenOffAt: new Date().toISOString(), writeOffReason: r }); onClose(); } }}>Write off</button>
          : <button onClick={async () => { await save("expected", item.id, { writtenOffAt: null }); onClose(); }}>Reopen</button>}
        <button className="danger" onClick={async () => { await remove("expected", item.id); onClose(); }}>Delete</button></div>}
    </Sheet>
  );
}
