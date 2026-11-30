import { useMemo, useState } from "react";
import { Amt } from "../components/Amt";
import type { Entry, Tag } from "../data/db";
import { useAccountMap, useAccounts, useCategories, useCategoryMap, useLinkMap, useMonthEntries, usePendingIds, useTags } from "../data/hooks";
import { dayLabel, monthLong, today } from "../logic/dates";
import { inr } from "../logic/money";
import { isActiveFor } from "../logic/tags";
import { byCategory, live, totals } from "../logic/totals";
import { EntryRow } from "../components/EntryRow";
import { EntryTable } from "../components/EntryTable";
import { applyFilter, FilterBar, isFiltered, NO_FILTER, type Filter } from "../components/Filters";
import { MonthNotes } from "../components/MonthNotes";

export function MonthPage({ month, desktop, selected, onEdit, onSelect, onAdd, onTag }: {
  month: string; desktop: boolean; selected: string | null; onEdit: (e: Entry) => void; onSelect: (e: Entry) => void; onAdd: () => void; onTag: (id: string) => void;
}) {
  const raw = useMonthEntries(month);
  const cats = useCategoryMap();
  const accts = useAccountMap();
  const accountList = useAccounts();
  const catList = useCategories();
  const pending = usePendingIds();
  const tags = useTags();
  const links = useLinkMap("entryTag");
  const [f, setF] = useState<Filter>(NO_FILTER);
  const tagsOf = (id: string) => (links.get(id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const base = useMemo(() => raw.filter((e) => !e.deletedAt && e.date && e.type), [raw]);
  const monthTags = useMemo(() => {
    const ids = new Set(base.flatMap((e) => links.get(e.id) ?? []));
    return tags.filter((t) => ids.has(t.id) || t.pinned);
  }, [base, links, tags]);
  const monthCats = useMemo(() => catList.filter((c) => base.some((e) => e.categoryId === c.id)), [base, catList]);
  const entries = useMemo(() => applyFilter(base, f, (id) => links.get(id) ?? [])
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))), [base, f, links]);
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
  const tagShare = monthTags.map((tg) => ({ tg, v: base.filter((e) => live(e) && e.type === "Outgoing" && links.get(e.id)?.includes(tg.id)).reduce((s, e) => s + e.amountPaise, 0) })).filter((x) => x.v);

  return (
    <>
      {activeNow.length > 0 && <div className="banner info">
        {activeNow.map((x) => <b key={x.id} style={{ color: x.color }}>{x.emoji} {x.name}</b>)} is on · new entries are tagged
        <button onClick={() => onTag(activeNow[0].id)}>Open</button></div>}
      <section className="summary" aria-label="Month summary">
        <div><div className="label">Spent in {monthLong(month)}{isFiltered(f) ? " · filtered" : ""}</div><div className="big num">{inr(t.spent)}</div>
</div>
        <div className="row">
          <div className="stat in"><span className="label">Received</span><b><Amt v={t.received} /></b></div>
          <div className="stat"><span className="label">Net</span><b><Amt v={Math.abs(net)} prefix={net < 0 ? "−" : "+"} /></b></div>
          <div className="stat"><span className="label">Transfers</span><b className="muted"><Amt v={t.transfers} /></b></div>
        </div>
        {(t.investments > 0 || (!isFiltered(f) && tagShare.length > 0)) && <div className="sum-chips" aria-label="Spent, split">
          {t.investments > 0 && <>
            <span className="sum-chip"><span className="muted">Expenses</span><Amt v={t.spent - t.investments} className="num" short={!desktop} /></span>
            <span className="sum-chip inv"><span className="muted">Investments</span><Amt v={t.investments} className="num" short={!desktop} /></span></>}
          {!isFiltered(f) && tagShare.map(({ tg, v }) => (
            <button key={tg.id} className="sum-chip tag" style={{ ["--c" as string]: tg.color ?? "#64748b" }} onClick={() => onTag(tg.id)} title={`Open ${tg.name}`}>
              <span className="muted">of which</span><span className="ell">{tg.emoji} {tg.name}</span><Amt v={v} className="num" short={!desktop} /></button>))}
        </div>}
        {catBars.length > 0 && <div className="barwrap">
          <div className="bar">{catBars.map(([k, v]) => <span key={k ?? "none"} style={{ flex: v, background: color(k) }} title={name(k)} />)}</div>
          <div className="legend">{catBars.slice(0, desktop ? 6 : 4).map(([k, v]) => <span key={k ?? "none"}><i style={{ background: color(k) }} />{name(k)} <b><Amt v={v} /></b></span>)}</div>
        </div>}
      </section>
      <FilterBar f={f} set={setF} tags={monthTags} cats={monthCats} accts={accountList} />
      {!days.length && <div className="empty">{isFiltered(f) ? "Nothing matches this filter." : <>No entries in {monthLong(month)} {month.slice(0, 4)}.<br /><button className="btn-s" onClick={onAdd}>Add the first one</button></>}</div>}
      {desktop && days.length > 0 && <EntryTable entries={entries} cats={cats} accts={accts} tagsOf={tagsOf} pending={pending} selected={selected} onSelect={onSelect} />}
      {!desktop && days.map(([d, list]) => {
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
