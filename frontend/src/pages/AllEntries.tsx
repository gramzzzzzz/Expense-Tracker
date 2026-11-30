import { useMemo, useState } from "react";
import type { Entry, Tag } from "../data/db";
import { useAccountMap, useAccounts, useAllEntries, useCategories, useCategoryMap, useLinkMap, usePendingIds, useTags } from "../data/hooks";
import { dayLabel } from "../logic/dates";
import { inr } from "../logic/money";
import { live, totals } from "../logic/totals";
import { matches } from "../components/Search";
import { EntryRow } from "../components/EntryRow";
import { EntryTable } from "../components/EntryTable";
import { applyFilter, FilterBar, NO_FILTER, type Filter } from "../components/Filters";

/** Every entry across months: search + the same filters as a month. */
export function AllEntriesPage({ desktop, selected, onSelect, onEdit }: { desktop: boolean; selected: string | null; onSelect: (e: Entry) => void; onEdit: (e: Entry) => void }) {
  const all = useAllEntries();
  const cats = useCategoryMap();
  const accts = useAccountMap();
  const accountList = useAccounts();
  const catList = useCategories();
  const tags = useTags();
  const links = useLinkMap("entryTag");
  const pending = usePendingIds();
  const [q, setQ] = useState("");
  const [f, setF] = useState<Filter>(NO_FILTER);
  const [limit, setLimit] = useState(200);
  const tagsOf = (id: string) => (links.get(id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const list = useMemo(() => applyFilter(all.filter((e) => !e.deletedAt && e.date && e.type), f, (id) => links.get(id) ?? [])
    .filter((e) => !q.trim() || matches(e, q, { tagNames: tagsOf(e.id).map((t) => t.name), catName: (e.categoryId && cats.get(e.categoryId)?.name) || "" }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))), [all, f, q, links, cats, tags]);
  const t = totals(list.filter(live), cats);
  const shown = list.slice(0, limit);
  return (
    <>
      <input className="searchbox" aria-label="Search entries" placeholder="Search: names, breakdown, #tag, >1000" value={q} onChange={(e) => setQ(e.target.value)} />
      <FilterBar f={f} set={setF} tags={tags.filter((x) => !x.archived)} cats={catList} accts={accountList} />
      <div className="day"><span>{list.length} entries</span><span className="num">−{inr(t.spent)} · +{inr(t.received)}</span></div>
      {desktop ? <EntryTable entries={shown} cats={cats} accts={accts} tagsOf={tagsOf} pending={pending} selected={selected} onSelect={onSelect} showYear />
        : <div className="list">{shown.map((e) => (
          <div key={e.id}><div className="muted" style={{ fontSize: 11.5, padding: "6px 14px 0" }}>{dayLabel(e.date)} {e.date.slice(0, 4)}</div>
            <EntryRow e={e} cats={cats} accts={accts} tags={tagsOf(e.id)} pending={pending.has(e.id)} onClick={() => onEdit(e)} /></div>))}</div>}
      {list.length > limit && <button className="link" onClick={() => setLimit(limit + 200)}>Show more ({list.length - limit} left)</button>}
    </>
  );
}
