import type { Account, Category, Entry, Tag } from "../data/db";
import { formatMoney } from "../logic/currency";
import { dayLabel } from "../logic/dates";
import { inr } from "../logic/money";
import { TagPill } from "./EntryRow";

/** Desktop: the sheet's columns as a table, grouped by day (design doc 5.3). */
export function EntryTable({ entries, cats, accts, tagsOf, pending, selected, onSelect, showYear = false }: {
  entries: Entry[]; cats: Map<string, Category>; accts: Map<string, Account>; tagsOf: (id: string) => Tag[];
  pending: Set<string>; selected?: string | null; onSelect: (e: Entry) => void; showYear?: boolean;
}) {
  let last = "";
  return (
    <table className="grid">
      <colgroup><col style={{ width: "28%" }} /><col style={{ width: "17%" }} /><col style={{ width: "15%" }} />
        <col style={{ width: "11%" }} /><col style={{ width: 118 }} /><col /></colgroup>
      <thead><tr><th>To / From</th><th>Category</th><th>Means</th><th>Account</th><th className="r">Amount</th><th>Notes</th></tr></thead>
      <tbody>{entries.map((e) => {
        const day = e.date !== last ? <tr className="dayrow" key={"d" + e.date}><td colSpan={6}>{dayLabel(e.date)}{showYear ? " " + e.date.slice(0, 4) : ""}</td></tr> : null;
        last = e.date;
        const xfer = e.type === "Internal Transfer";
        const c = e.categoryId ? cats.get(e.categoryId) : undefined;
        const party = xfer ? `${accts.get(e.accountId)?.name ?? ""} → ${(e.toAccountId && accts.get(e.toAccountId)?.name) || e.party || ""}` : e.party;
        const foreign = e.currency && e.currency !== "INR" && e.amountMinor;
        const notes = [...(e.breakdown ?? []).map((b) => (b.amountPaise != null ? `${b.text} ${inr(b.amountPaise)}` : b.text)), e.comments].filter(Boolean).join(" · ");
        return [day, (
          <tr key={e.id} className={selected === e.id ? "sel" : ""} tabIndex={0} onClick={() => onSelect(e)} onKeyDown={(k) => k.key === "Enter" && onSelect(e)}>
            <td><span className={`tdir ${e.type === "Incoming" ? "in" : xfer ? "x" : ""}`} title={e.type}>{xfer ? "⇄" : e.type === "Incoming" ? "↓" : "↑"}</span>{pending.has(e.id) && <span className="pend" title="Not synced yet" />} {party} {tagsOf(e.id).map((t) => <TagPill key={t.id} t={t} />)}</td>
            <td className="muted">{c ? `${c.emoji ?? ""} ${c.name}` : ""}</td>
            <td className="muted">{e.means}</td>
            <td>{accts.get(e.accountId)?.name}</td>
            <td className="r num" style={{ fontWeight: 600, color: e.type === "Incoming" ? "var(--in)" : xfer ? "var(--muted)" : undefined }}>
              {e.amountPaise ? inr(e.amountPaise) : <span className="danger">Rate needed</span>}
              {foreign ? <div className="muted" style={{ fontSize: 11.5, fontWeight: 500 }}>{formatMoney(e.amountMinor as number, e.currency!)}</div> : null}</td>
            <td className="muted">{notes}</td>
          </tr>)];
      })}</tbody>
    </table>
  );
}
