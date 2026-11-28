import { useMemo, useState } from "react";
import type { Entry, Tag } from "../data/db";
import { useAccountMap, useAllEntries, useCategoryMap, useLinkMap, usePendingIds, useTags } from "../data/hooks";
import { norm } from "../logic/autocomplete";
import { dayLabel } from "../logic/dates";
import { inr } from "../logic/money";
import { live } from "../logic/totals";
import { EntryRow } from "./EntryRow";
import { Sheet } from "./Sheet";

/** Search: words match party, means, breakdown, comments, category; #tag; >1000 / <500 / =313 on amounts. */
export function matches(e: Entry, q: string, ctx: { tagNames: string[]; catName: string }): boolean {
  const hay = norm([e.party, e.means, e.comments, ctx.catName, ...(e.breakdown ?? []).map((b) => b.text)].join(" "));
  for (const tok of q.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([<>=])(\d+(?:\.\d+)?)$/.exec(tok);
    if (m) {
      const v = Number(m[2]) * 100;
      if (m[1] === ">" && !(e.amountPaise > v)) return false;
      if (m[1] === "<" && !(e.amountPaise < v)) return false;
      if (m[1] === "=" && e.amountPaise !== Math.round(v)) return false;
      continue;
    }
    if (tok.startsWith("#")) {
      const t = norm(tok.slice(1));
      if (!ctx.tagNames.some((n) => norm(n).includes(t))) return false;
      continue;
    }
    if (!hay.includes(norm(tok))) return false;
  }
  return true;
}

export function SearchSheet({ onClose, onEdit }: { onClose: () => void; onEdit: (e: Entry) => void }) {
  const entries = useAllEntries();
  const tags = useTags();
  const links = useLinkMap("entryTag");
  const cats = useCategoryMap();
  const accts = useAccountMap();
  const pending = usePendingIds();
  const [q, setQ] = useState("");
  const tagsOf = (id: string) => (links.get(id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const res = useMemo(() => (q.trim() ? entries.filter((e) => live(e) && matches(e, q, {
    tagNames: tagsOf(e.id).map((t) => t.name), catName: (e.categoryId && cats.get(e.categoryId)?.name) || "" }))
    .sort((a, b) => (a.date < b.date ? 1 : -1)) : []), [q, entries, links, tags, cats]);
  const total = res.filter((e) => e.type === "Outgoing").reduce((s, e) => s + e.amountPaise, 0);
  return (
    <Sheet label="Search" onClose={onClose} className="notif">
      <input autoFocus aria-label="Search entries" placeholder="Search: petrol, #trip, >1000" value={q} onChange={(e) => setQ(e.target.value)}
        style={{ width: "100%", border: "1px solid var(--border)", borderRadius: 12, padding: "10px 12px", background: "var(--surface)", fontSize: 16 }} />
      {q.trim() && <div className="day"><span>{res.length} result{res.length === 1 ? "" : "s"}</span><span className="num">{total ? `−${inr(total)} spent` : ""}</span></div>}
      <div className="list">{res.slice(0, 200).map((e) => (
        <div key={e.id}><div className="muted" style={{ fontSize: 11.5, padding: "6px 14px 0" }}>{dayLabel(e.date)} {e.date.slice(0, 4)}</div>
          <EntryRow e={e} cats={cats} accts={accts} tags={tagsOf(e.id)} pending={pending.has(e.id)} onClick={() => { onClose(); onEdit(e); }} /></div>))}</div>
    </Sheet>
  );
}
