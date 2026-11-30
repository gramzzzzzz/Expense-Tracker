import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Entry, type Tag } from "../data/db";
import { useAccountMap, useAllEntries, useCategoryMap, useExpected, useLinkMap, usePendingIds, useSettlements, useTags } from "../data/hooks";
import { save, setLinks } from "../data/repo";
import { dayLabel, monthLong, today } from "../logic/dates";
import { isOpen, view } from "../logic/expected";
import { inr, inrShort } from "../logic/money";
import { isActiveFor } from "../logic/tags";
import { live } from "../logic/totals";
import { EntryRow } from "../components/EntryRow";
import { Sheet } from "../components/Sheet";
import { Icon } from "../components/Icon";
import { Check } from "../components/Select";
import { TagEditor } from "../components/TagEditor";

function tagStats(tagId: string, entries: Entry[], links: Map<string, string[]>) {
  const list = entries.filter((e) => live(e) && links.get(e.id)?.includes(tagId));
  const paid = list.filter((e) => e.type === "Outgoing").reduce((s, e) => s + e.amountPaise, 0);
  const back = list.filter((e) => e.type === "Incoming").reduce((s, e) => s + e.amountPaise, 0);
  return { list, paid, back, net: paid - back };
}
const range = (t: Tag) => (t.startDate ? `${dayLabel(t.startDate).replace(/^\w+ /, "")}${t.endDate ? " – " + dayLabel(t.endDate).replace(/^\w+ /, "") : " onwards"}` : "");

export function TagsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const tags = useTags();
  const entries = useAllEntries();
  const links = useLinkMap("entryTag");
  const [editing, setEditing] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const now = today();
  const groups: [string, Tag[]][] = [
    ["Pinned", tags.filter((t) => t.pinned && !t.archived)],
    ["Active", tags.filter((t) => !t.pinned && isActiveFor(t, now))],
    ["Tags", tags.filter((t) => !t.pinned && !t.archived && !isActiveFor(t, now))],
    ["Archived", tags.filter((t) => t.archived)],
  ];
  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 4 }}><button className="btn-s" onClick={() => setEditing(true)}>+ New tag</button></div>
      {!tags.length && <div className="empty">Tags group entries such as a trip, while each entry still appears in its own month.</div>}
      {groups.map(([title, list]) => list.length > 0 && (title !== "Archived" || showArchived) && (
        <div key={title}><div className="day"><span>{title}</span><span>{list.length}</span></div>
          <div className="list">{list.map((t) => {
            const s = tagStats(t.id, entries, links);
            return (
              <div className="tx" key={t.id} role="button" tabIndex={0} onClick={() => onOpen(t.id)} onKeyDown={(k) => k.key === "Enter" && onOpen(t.id)}>
                <div className="av" style={{ background: t.color, color: "#fff" }}>{t.emoji}</div>
                <div style={{ minWidth: 0 }}><div className="t">{t.pinned && <Icon n="pin" className="tiny" />}{t.name}</div><div className="s">{[range(t), `${s.list.length} entries`].filter(Boolean).join(" · ")}</div></div>
                <div className="amt num">{inr(s.net)}<small>net cost</small></div>
              </div>);
          })}</div></div>))}
      {groups[3][1].length > 0 && <button className="link" onClick={() => setShowArchived(!showArchived)}>{showArchived ? "Hide" : "Show"} archived ({groups[3][1].length})</button>}
      {editing && <TagEditor onClose={() => setEditing(false)} onSaved={onOpen} />}
    </>
  );
}

export function TagPage({ id, onEdit, onBack }: { id: string; onEdit: (e: Entry) => void; onBack: () => void }) {
  const tag = useLiveQuery(() => db.tag.get(id), [id]);
  const entries = useAllEntries();
  const links = useLinkMap("entryTag");
  const expLinks = useLinkMap("expectedTag");
  const cats = useCategoryMap();
  const accts = useAccountMap();
  const allTags = useTags();
  const pending = usePendingIds();
  const expected = useExpected();
  const settlements = useSettlements();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const s = useMemo(() => tagStats(id, entries, links), [id, entries, links]);
  const exp = view(expected, settlements, today()).filter((e) => isOpen(e) && e.direction === "in" && expLinks.get(e.id)?.includes(id));
  const expAmt = exp.reduce((a, e) => a + e.remaining, 0);
  if (!tag) return null;
  if (tag.deletedAt) return <div className="empty">This tag was deleted. <button className="link" onClick={onBack}>Back to tags</button></div>;
  const byMonth = new Map<string, number>();
  const byCat = new Map<string, number>();
  const byParty = new Map<string, number>();
  for (const e of s.list.filter((e) => e.type === "Outgoing")) {
    byMonth.set(e.date.slice(0, 7), (byMonth.get(e.date.slice(0, 7)) ?? 0) + e.amountPaise);
    const c = e.categoryId ? cats.get(e.categoryId)?.name ?? "Other" : "No category";
    byCat.set(c, (byCat.get(c) ?? 0) + e.amountPaise);
    byParty.set(e.party || "—", (byParty.get(e.party || "—") ?? 0) + e.amountPaise);
  }
  const bars = (m: Map<string, number>) => {
    const arr = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const max = arr[0]?.[1] ?? 1;
    return arr.map(([k, v]) => <div className="hbar" key={k}><span className="ell">{k}</span><div className="track"><span style={{ width: `${(v / max) * 100}%`, background: tag.color }} /></div><span className="num">{inrShort(v)}</span></div>);
  };
  const activeNow = isActiveFor(tag, today());
  const d = tag.defaults ?? {};
  const sorted = [...s.list].sort((a, b) => (a.date < b.date ? 1 : -1));
  return (
    <>
      <button className="link" onClick={onBack}>‹ All tags</button>
      <section className="hero" style={{ background: `linear-gradient(135deg, ${tag.color}, color-mix(in srgb, ${tag.color} 60%, #000))` }}>
        <div className="k">{tag.emoji} {tag.kind ? tag.kind[0].toUpperCase() + tag.kind.slice(1) : "Tag"}{range(tag) ? ` · ${range(tag)}` : ""}</div>
        <h2>{tag.name}</h2>
        <div className="k">Net cost so far</div><div className="big num">{inr(s.net)}</div>
        {tag.budgetPaise ? <div className="k">Budget {inr(tag.budgetPaise)} · {s.net > tag.budgetPaise ? `${inr(s.net - tag.budgetPaise)} over` : `${inr(tag.budgetPaise - s.net)} left`}</div> : null}
        {activeNow && <div className="live"><i />Active: new entries get this tag</div>}
        <div className="grid"><div>Paid<b className="num">{inrShort(s.paid)}</b></div><div>Got back<b className="num">{inrShort(s.back)}</b></div><div>Expected<b className="num">{inrShort(expAmt)}</b></div></div>
      </section>
      <div className="row-actions" style={{ marginBottom: 14 }}>
        <button aria-pressed={!!tag.pinned} onClick={() => void save("tag", tag.id, { pinned: !tag.pinned })}><Icon n="pin" /> {tag.pinned ? "Unpin" : "Pin"}</button>
        <button onClick={() => setEditing(true)}>Edit</button>
        <button onClick={() => setAdding(true)}>Add past entries</button>
      </div>
      {(d.currency || d.means || d.accountId || d.categoryId) && <div className="card"><h3>Defaults for new entries</h3><div className="defs">
        {d.currency && <span><small>Currency</small>{d.currency}{d.fixedRate ? ` @ ₹${d.fixedRate}` : ""}</span>}
        {d.means && <span><small>Means</small>{d.means}</span>}
        {d.accountId && <span><small>Account</small>{accts.get(d.accountId)?.name}</span>}
        {d.categoryId && <span><small>Category</small>{cats.get(d.categoryId)?.emoji} {cats.get(d.categoryId)?.name}</span>}</div></div>}
      {byMonth.size > 0 && <div className="card"><h3>Shows up in these months</h3><div className="months">
        {[...byMonth.entries()].sort().map(([m, v]) => <div key={m}>{monthLong(m)} {m.slice(0, 4)}<b className="num">{inr(v)}</b></div>)}</div></div>}
      {byCat.size > 1 && <div className="card"><h3>Where it went</h3>{bars(byCat)}</div>}
      {byParty.size > 0 && <div className="card"><h3>Paid to</h3>{bars(byParty)}</div>}
      {exp.length > 0 && <div className="card"><h3>Still expected</h3>{exp.map((e) => <div className="hbar" key={e.id}><span className="ell">{e.party}</span><span className="muted ell">{e.comments}</span><span className="num">{inr(e.remaining)}</span></div>)}</div>}
      <div className="day"><span>Entries</span><span>{s.list.length}</span></div>
      <div className="list">{sorted.map((e) => <EntryRow key={e.id} e={e} cats={cats} accts={accts} pending={pending.has(e.id)}
        tags={(links.get(e.id) ?? []).filter((x) => x !== id).map((x) => allTags.find((t) => t.id === x)).filter(Boolean) as Tag[]} onClick={() => onEdit(e)} />)}</div>
      {editing && <TagEditor tag={tag} onClose={() => setEditing(false)} />}
      {adding && <AddPast tag={tag} entries={entries} links={links} onClose={() => setAdding(false)} />}
    </>
  );
}

function AddPast({ tag, entries, links, onClose }: { tag: Tag; entries: Entry[]; links: Map<string, string[]>; onClose: () => void }) {
  const from = tag.startDate ?? "";
  const to = tag.endDate ?? "";
  const [q, setQ] = useState("");
  const cands = entries.filter((e) => live(e) && !links.get(e.id)?.includes(tag.id) && (!from || e.date >= from) && (!to || e.date <= to)
    && (!q || `${e.party} ${e.breakdown?.map((b) => b.text).join(" ")}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 200);
  const [sel, setSel] = useState<Set<string>>(() => new Set(from ? cands.map((e) => e.id) : []));
  return (
    <Sheet label="Add past entries" onClose={onClose} className="notif">
      <div className="phead left"><b>Add entries to {tag.name}</b></div>
      <p className="muted ssub">{from ? `Entries between ${dayLabel(from)}${to ? " and " + dayLabel(to) : ""} without this tag. Untick any that don't belong.` : "Pick entries to tag. Set dates on the tag to narrow this list."}</p>
      <input aria-label="Filter" placeholder="Filter by name or breakdown" value={q} onChange={(e) => setQ(e.target.value)}
        style={{ width: "100%", border: "1px solid var(--border)", borderRadius: 10, padding: "8px 10px", background: "var(--surface)", margin: "6px 0" }} />
      <div className="list">{cands.map((e) => (
        <div className="acct-row" key={e.id}><span style={{ flex: 1, minWidth: 0 }}><Check checked={sel.has(e.id)} onChange={(v) => { const n = new Set(sel); if (v) n.add(e.id); else n.delete(e.id); setSel(n); }}>
          {e.type === "Internal Transfer" ? "Transfer" : e.party} <span className="muted">· {dayLabel(e.date)}</span></Check></span><span className="num">{inr(e.amountPaise)}</span></div>))}
        {!cands.length && <div className="acct-row muted">Nothing to add.</div>}</div>
      <button className="save" disabled={!sel.size} onClick={async () => {
        for (const eid of sel) await setLinks("entryTag", eid, [...(links.get(eid) ?? []), tag.id]);
        onClose();
      }}>Tag {sel.size} entr{sel.size === 1 ? "y" : "ies"}</button>
    </Sheet>
  );
}
