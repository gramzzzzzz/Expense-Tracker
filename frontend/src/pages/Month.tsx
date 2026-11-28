import { useMemo, useState } from "react";
import type { Entry, Tag } from "../data/db";
import { useAccountMap, useCategoryMap, useLinkMap, useMonthEntries, usePendingIds, useTags } from "../data/hooks";
import { dayLabel, monthLong, today } from "../logic/dates";
import { inr, inrShort } from "../logic/money";
import { isActiveFor } from "../logic/tags";
import { byCategory, live, totals } from "../logic/totals";
import { EntryRow } from "../components/EntryRow";
import { MonthNotes } from "../components/MonthNotes";

type Filter = "all" | "Outgoing" | "Incoming" | "Internal Transfer" | `tag:${string}`;

export function MonthPage({ month, onEdit, onAdd, onTag }: { month: string; onEdit: (e: Entry) => void; onAdd: () => void; onTag: (id: string) => void }) {
  const raw = useMonthEntries(month);
  const cats = useCategoryMap();
  const accts = useAccountMap();
  const pending = usePendingIds();
  const tags = useTags();
  const links = useLinkMap("entryTag");
  const [filter, setFilter] = useState<Filter>("all");
  const tagsOf = (id: string) => (links.get(id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const monthTags = useMemo(() => {
    const ids = new Set(raw.filter(live).flatMap((e) => links.get(e.id) ?? []));
    return tags.filter((t) => ids.has(t.id));
  }, [raw, links, tags]);
  const entries = useMemo(() => raw.filter((e) => !e.deletedAt && e.date && e.type).filter((e) =>
    filter === "all" || (filter.startsWith("tag:") ? links.get(e.id)?.includes(filter.slice(4)) : e.type === filter))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))), [raw, filter, links]);
  const t = totals(entries, cats);
  const catBars = byCategory(entries);
  const days = useMemo(() => {
    const m = new Map<string, Entry[]>();
    entries.forEach((e) => m.set(e.date, [...(m.get(e.date) ?? []), e]));
    return [...m.entries()];
  }, [entries]);
  const color = (id: string | null) => (id && cats.get(id)?.color) || "#94a3b8";
  const name = (id: string | null) => (id ? cats.get(id)?.name ?? "Unknown" : "No category");
  const net = t.received - t.spent;
  const activeNow = tags.filter((x) => isActiveFor(x, today()));
  const tagShare = monthTags.map((tg) => ({ tg, v: raw.filter((e) => live(e) && e.type === "Outgoing" && links.get(e.id)?.includes(tg.id)).reduce((s, e) => s + e.amountPaise, 0) })).filter((x) => x.v);
  const chips: [Filter, string, string?][] = [["all", "All"], ["Outgoing", "Outgoing"], ["Incoming", "Incoming"], ["Internal Transfer", "Transfers"],
    ...monthTags.map((tg) => [`tag:${tg.id}`, `${tg.emoji ?? ""} ${tg.name}`, tg.color] as [Filter, string, string])];

  return (
    <>
      {activeNow.length > 0 && <div className="banner" style={{ background: "var(--surface)", boxShadow: "var(--shadow)" }}>
        {activeNow.map((x) => <b key={x.id} style={{ color: x.color }}>{x.emoji} {x.name}</b>)} is on · new entries are tagged
        <button onClick={() => onTag(activeNow[0].id)}>Open</button></div>}
      <section className="summary" aria-label="Month summary">
        <div><div className="label">Spent in {monthLong(month)}{filter !== "all" ? " · filtered" : ""}</div><div className="big num">{inr(t.spent)}</div>
          {t.investments > 0 && <div className="split num">{inr(t.spent - t.investments)} everyday · {inrShort(t.investments)} investments</div>}
          {filter === "all" && tagShare.map(({ tg, v }) => <div className="split num" key={tg.id}>of which {tg.emoji} {tg.name} {inr(v)}</div>)}</div>
        <div className="row">
          <div className="stat in"><span className="label">Received</span><b className="num">{inrShort(t.received)}</b></div>
          <div className="stat"><span className="label">Net</span><b className="num">{net < 0 ? "−" : "+"}{inrShort(Math.abs(net)).replace("−", "")}</b></div>
          <div className="stat"><span className="label">Transfers</span><b className="num muted">{inrShort(t.transfers)}</b></div>
        </div>
        {catBars.length > 0 && <div className="barwrap">
          <div className="bar">{catBars.map(([k, v]) => <span key={k ?? "none"} style={{ flex: v, background: color(k) }} title={name(k)} />)}</div>
          <div className="legend">{catBars.slice(0, 4).map(([k, v]) => <span key={k ?? "none"}><i style={{ background: color(k) }} />{name(k)} <b className="num">{inrShort(v)}</b></span>)}</div>
        </div>}
      </section>
      <div className="chips" role="group" aria-label="Filter">
        {chips.map(([f, l, c]) => (
          <button key={f} className={`chip ${filter === f ? "on" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {c && <span className="sw" style={{ background: c }} />}{l}</button>))}
      </div>
      {!days.length && <div className="empty">No entries in {monthLong(month)} {month.slice(0, 4)}.<br /><button className="btn-s" onClick={onAdd}>Add the first one</button></div>}
      {days.map(([d, list]) => {
        const spent = list.filter((e) => live(e) && e.type === "Outgoing").reduce((s, e) => s + e.amountPaise, 0);
        return (
          <div key={d}>
            <div className="day"><span>{dayLabel(d)}</span><span className="num">{spent ? "−" + inr(spent) : ""}</span></div>
            <div className="list">{list.map((e) => <EntryRow key={e.id} e={e} cats={cats} accts={accts} tags={tagsOf(e.id)} pending={pending.has(e.id)} onClick={() => onEdit(e)} />)}</div>
          </div>
        );
      })}
      <MonthNotes month={month} />
    </>
  );
}
