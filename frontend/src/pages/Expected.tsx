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
import { ask, confirmDialog } from "../components/Dialog";
import { DatePicker } from "../components/DatePicker";
import { norm } from "../logic/autocomplete";
import { useAccountMap } from "../data/hooks";
import type { Preset } from "../components/EntryForm";

type Filter = "open" | "in" | "out" | "settled";

export function ExpectedPage({ onSettle }: { onSettle: (p: Preset) => void }) {
  const items = useExpected();
  const settlements = useSettlements();
  const links = useLinkMap("expectedTag");
  const tags = useTags();
  const [filter, setFilter] = useState<Filter>("open");
  const [form, setForm] = useState<{ item?: Expected } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const now = today();
  const all = useMemo(() => view(items, settlements, now), [items, settlements, now]);
  const open = all.filter(isOpen);
  const sumIn = open.filter((e) => e.direction === "in").reduce((s, e) => s + e.remaining, 0);
  const sumOut = open.filter((e) => e.direction === "out").reduce((s, e) => s + e.remaining, 0);
  const overdue = open.filter((e) => e.overdue).length;
  // Open balance per person across all their items: what they owe me minus what I owe them.
  const people = useMemo(() => {
    const m = new Map<string, { name: string; in: number; out: number; ids: string[]; inIds: string[]; outIds: string[] }>();
    for (const e of open) {
      const k = norm(e.party); const p = m.get(k) ?? { name: e.party, in: 0, out: 0, ids: [], inIds: [], outIds: [] };
      if (e.direction === "in") { p.in += e.remaining; p.inIds.push(e.id); } else { p.out += e.remaining; p.outIds.push(e.id); }
      p.ids.push(e.id); m.set(k, p);
    }
    return [...m.values()].sort((a, b) => (b.in - b.out) - (a.in - a.out));
  }, [open]);
  const shown = all.filter((e) => (!person || norm(e.party) === person) && (filter === "settled" ? !isOpen(e) : isOpen(e) && (filter === "open" || e.direction === filter)))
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
        <div style={{ minWidth: 0, cursor: "pointer" }} role="button" tabIndex={0} aria-label={`Open ${e.party}`} onClick={() => setDetail(e.id)} onKeyDown={(k) => k.key === "Enter" && setDetail(e.id)}>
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
      {people.length > 1 && <div className="card exp-people"><h3>By person</h3>
        {people.map((p) => {
          const net = p.in - p.out;
          return (
            <div key={p.name} className={`exp-person ${person === norm(p.name) ? "on" : ""}`}>
              <button className="exp-person-main" onClick={() => setPerson(person === norm(p.name) ? null : norm(p.name))} aria-pressed={person === norm(p.name)}>
                <Avatar name={p.name} /><span className="ell"><b>{p.name}</b><span className="muted ssub">{p.ids.length} open item{p.ids.length === 1 ? "" : "s"}</span></span>
                <span className={`num ${net >= 0 ? "in-text" : ""}`}><b>{net >= 0 ? "owes you " : "you owe "}<Amt v={Math.abs(net)} className="" /></b></span>
              </button>
              {p.inIds.length > 1 && <button className="btn-s" onClick={() => onSettle({ type: "Incoming", party: p.name, amountPaise: p.in, settleIds: p.inIds })}>Received all</button>}
            </div>);
        })}</div>}
      {person && <div className="banner">Showing {people.find((p) => norm(p.name) === person)?.name ?? "one person"} only<button onClick={() => setPerson(null)}>Show everyone</button></div>}
      <div className="chips">{([["open", "Open"], ["in", "Owed to me"], ["out", "I owe"], ["settled", "Settled"]] as [Filter, string][]).map(([f, l]) =>
        <button key={f} className={`chip ${filter === f ? "on" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{l}</button>)}</div>
      <button className="save" onClick={() => setForm({})}><Icon n="plus" /> Expect money</button>
      {!shown.length && <div className="empty">{filter === "settled" ? "Nothing settled yet." : "Nothing expected. Add a refund or a friend's repayment you're waiting for."}</div>}
      {shown.length > 0 && <div className="list" style={{ marginTop: 12 }}>{shown.map(row)}</div>}
      {form && <ExpectedForm item={form.item} onClose={() => setForm(null)} />}
      {detail && !form && <ExpectedDetail id={detail} onClose={() => setDetail(null)} onEdit={(item) => setForm({ item })} onSettle={(p) => { setDetail(null); onSettle(p); }} />}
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
        </div>
        <div style={{ marginTop: 8 }}><DatePicker label="Expected date" value={date} onChange={setDate} quick={false} noneLabel="Pick a date" /></div></div>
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

/** One expected item: how much is open, every payment against it, where it came from, and the actions. */
export function ExpectedDetail({ id, onClose, onEdit, onSettle }: { id: string; onClose: () => void; onEdit: (e: Expected) => void; onSettle: (p: Preset) => void }) {
  const items = useExpected();
  const settlements = useSettlements();
  const entries = useAllEntries();
  const accts = useAccountMap();
  const links = useLinkMap("expectedTag");
  const tags = useTags();
  const all = useMemo(() => view(items, settlements, today()), [items, settlements]);
  const e = all.find((x) => x.id === id);
  if (!e) return null;
  const byId = new Map(entries.map((x) => [x.id, x]));
  const pays = settlements.filter((s) => s.expectedId === id).map((s) => ({ s, en: byId.get(s.entryId) })).filter((p) => p.en)
    .sort((a, b) => a.en!.date.localeCompare(b.en!.date));
  const src = e.sourceEntryId ? byId.get(e.sourceEntryId) : undefined;
  const siblings = src ? all.filter((x) => x.sourceEntryId === src.id) : [];
  const mine = src ? src.amountPaise - siblings.filter((x) => x.direction === "in").reduce((a, x) => a + x.amountPaise, 0) : 0;
  const inDir = e.direction === "in";
  const tagList = (links.get(e.id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const status = e.status === "written-off" ? "Written off" : e.status === "settled" ? "Settled" : e.overdue ? "Overdue" : e.status === "partial" ? "Part paid" : "Open";
  return (
    <Sheet label={`${e.party}, expected money`} onClose={onClose}>
      <div className="xd-head"><Avatar name={e.party} />
        <div style={{ flex: 1, minWidth: 0 }}><b>{e.party}</b><div className="muted ssub">{inDir ? "Owes you" : "You owe"}{e.comments ? ` · ${e.comments}` : ""}</div></div>
        <span className={`badge ${e.overdue ? "late" : e.status === "partial" ? "part" : ""}`}>{status}</span></div>
      <div className="xd-amt">
        <div><span className="label">{isOpen(e) ? "Still open" : "Amount"}</span><b className={`num ${inDir ? "in-text" : ""}`}>{inr(isOpen(e) ? e.remaining : e.amountPaise)}</b></div>
        <div className="xd-of muted">{e.settled > 0 && <>{inr(e.settled)} paid of {inr(e.amountPaise)}</>}{e.expectedDate && <div>Expected by {dayLabel(e.expectedDate).replace(/^\w+ /, "")} {e.expectedDate.slice(0, 4)}</div>}</div>
      </div>
      <div className="prog xd-prog"><span style={{ width: `${Math.min(100, (e.settled / e.amountPaise) * 100)}%` }} /></div>
      {tagList.length > 0 && <div className="rowline" style={{ flexWrap: "wrap", marginTop: 10 }}>{tagList.map((t) => <TagPill key={t.id} t={t} />)}</div>}
      {e.writtenOffAt && <div className="banner">Written off {new Date(e.writtenOffAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}{e.writeOffReason ? `: ${e.writeOffReason}` : ""}</div>}

      <h3 className="xd-h">Payments</h3>
      {pays.length === 0 ? <div className="muted ssub">No payments yet. When {inDir ? `${e.party} pays you` : `you pay ${e.party}`}, record it here or add a {inDir ? "Received" : "Spent"} entry from {e.party}; the app offers to link it.</div>
        : <div className="xd-list">{pays.map(({ s, en }) => (
          <div key={s.id} className="xd-row"><span className="xd-date">{dayLabel(en!.date).replace(/^\w+ /, "")}</span>
            <span className="ell">{en!.party}<span className="muted ssub"> · {[en!.means, accts.get(en!.accountId)?.name].filter(Boolean).join(" · ")}</span></span>
            <b className="num in-text">{inr(s.amountPaise)}</b>
            <button className="split-x" aria-label={`Unlink payment of ${inr(s.amountPaise)}`} title="Unlink: the entry stays, it just stops settling this"
              onClick={async () => { if (await confirmDialog("Unlink this payment?", "The entry stays; it just stops counting towards this item.", "Unlink")) await remove("settlement", s.id); }}><Icon n="x" /></button></div>))}</div>}

      {src && <><h3 className="xd-h">From the expense</h3>
        <div className="xd-src"><div className="xd-row"><span className="xd-date">{dayLabel(src.date).replace(/^\w+ /, "")}</span><span className="ell">{src.party}</span><b className="num">{inr(src.amountPaise)}</b></div>
          {siblings.length > 0 && <div className="xd-split">{siblings.map((x) => (
            <div key={x.id} className={`xd-row ${x.id === e.id ? "me" : ""}`}><span className="xd-date" /><span className="ell">{x.party}{x.status === "settled" ? " ✓" : ""}</span>
              <span className="num">{inr(x.amountPaise)}{x.settled > 0 && x.status !== "settled" ? <span className="muted ssub"> · {inr(x.settled)} paid</span> : null}</span></div>))}
            {mine > 0 && <div className="xd-row"><span className="xd-date" /><span className="ell muted">Your share</span><span className="num muted">{inr(mine)}</span></div>}</div>}
        </div></>}

      {isOpen(e) && <button className="save" onClick={() => onSettle({ type: inDir ? "Incoming" : "Outgoing", party: e.party, amountPaise: e.remaining, tagIds: links.get(e.id) ?? [], settleIds: [e.id] })}>
        {inDir ? "Record money received" : "Record payment"}</button>}
      <div className="row-actions">
        <button onClick={() => onEdit(e)}>Edit</button>
        {!e.writtenOffAt ? isOpen(e) && <button onClick={async () => { const r = await ask({ title: "Write this off?", body: "It stops counting as expected money. Add a reason if you like.", input: "", placeholder: "Reason (optional)", ok: "Write off", danger: true }); if (r !== null) await save("expected", e.id, { writtenOffAt: new Date().toISOString(), writeOffReason: r }); }}>Write off</button>
          : <button onClick={() => void save("expected", e.id, { writtenOffAt: null })}>Reopen</button>}
        <button className="danger" onClick={async () => {
          if (pays.length && !(await confirmDialog("Delete this expected item?", `Its ${pays.length} payment${pays.length === 1 ? "" : "s"} stay as entries but no longer settle anything.`, "Delete", true))) return;
          await remove("expected", e.id); onClose(); }}>Delete</button>
      </div>
    </Sheet>
  );
}
