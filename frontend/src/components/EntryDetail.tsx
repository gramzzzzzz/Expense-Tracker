import { useLiveQuery } from "dexie-react-hooks";
import { db, type Entry, type Tag } from "../data/db";
import { useAccountMap, useCategoryMap, useExpected, useSettlements, usePendingIds } from "../data/hooks";
import { formatMoney } from "../logic/currency";
import { dayLabel, today } from "../logic/dates";
import { view } from "../logic/expected";
import { inr } from "../logic/money";
import { Avatar } from "./Avatar";
import { TagPill } from "./EntryRow";
import { Icon } from "./Icon";

/** Desktop side panel for the selected entry. */
export function EntryDetail({ id, tagsOf, onEdit, onClose }: { id: string; tagsOf: (id: string) => Tag[]; onEdit: (e: Entry) => void; onClose: () => void }) {
  const e = useLiveQuery(() => db.entry.get(id), [id]);
  const cats = useCategoryMap();
  const accts = useAccountMap();
  const pending = usePendingIds();
  const exp = view(useExpected(), useSettlements(), today());
  const paidBy = useLiveQuery(() => db.settlement.where("entryId").equals(id).toArray(), [id], []);
  if (!e) return null;
  const xfer = e.type === "Internal Transfer";
  const c = e.categoryId ? cats.get(e.categoryId) : undefined;
  const fromThis = exp.filter((x) => x.sourceEntryId === id);
  const settles = paidBy.filter((s) => !s.deletedAt).map((s) => ({ s, x: exp.find((x) => x.id === s.expectedId) })).filter((p) => p.x);
  const sign = e.type === "Incoming" ? "+" : e.type === "Outgoing" ? "−" : "";
  return (
    <div className="card detail">
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        {xfer ? <div className="av xf"><Icon n="swap" /></div> : <Avatar name={e.party || "?"} />}
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600 }}>{xfer ? "Transfer" : e.party}</div>
          <div className="muted" style={{ fontSize: 13 }}>{dayLabel(e.date)} {e.date.slice(0, 4)} · {e.means || "—"} · {accts.get(e.accountId)?.name}{xfer && e.toAccountId ? ` → ${accts.get(e.toAccountId)?.name}` : ""}</div></div>
        <button className="iconbtn sm" aria-label="Close" onClick={onClose}><Icon n="x" /></button>
      </div>
      <div className={`big num ${e.type === "Incoming" ? "in-text" : ""}`} style={{ fontSize: 28, fontWeight: 650, margin: "12px 0 4px" }}>{e.amountPaise ? sign + inr(e.amountPaise) : "Rate needed"}</div>
      {e.currency && e.currency !== "INR" && e.amountMinor ? <div className="muted ssub">{formatMoney(e.amountMinor as number, e.currency)}{e.fxRate ? ` at ₹${e.fxRate}` : ""}</div> : null}
      <div style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
        {tagsOf(e.id).map((t) => <TagPill key={t.id} t={t} />)}
        {c && <span className="badge">{c.emoji} {c.name}</span>}
        <span className="badge">{pending.has(e.id) ? "Not synced yet" : "Synced"}</span>
      </div>
      {(e.breakdown?.length ?? 0) > 0 && <><h3 style={{ marginTop: 16 }}>Breakdown</h3>
        <div className="det-lines">{e.breakdown!.map((b, i) => <div className="det-line" key={i}><span>{b.text || <span className="muted">(no description)</span>}</span><span className="num">{b.amountPaise != null ? inr(b.amountPaise) : ""}</span></div>)}</div></>}
      {e.comments && <><h3 style={{ marginTop: 14 }}>Comments</h3><p className="ssub" style={{ margin: 0 }}>{e.comments}</p></>}
      {fromThis.length > 0 && <><h3 style={{ marginTop: 14 }}>Expected back</h3>
        {fromThis.map((x) => <div className="hbar" key={x.id}><span className="ell">{x.party}</span>
          <div className="track"><span style={{ width: `${(x.settled / x.amountPaise) * 100}%`, background: "var(--in)" }} /></div><span className="num">{inr(x.remaining)}</span></div>)}</>}
      {settles.length > 0 && <><h3 style={{ marginTop: 14 }}>Settles</h3>
        <div className="det-lines">{settles.map(({ s, x }) => <div className="det-line" key={s.id}><span>{x!.party}{x!.comments ? <span className="muted"> · {x!.comments}</span> : null}</span><span className="num">{inr(s.amountPaise)}</span></div>)}</div></>}
      {e.createdAt && <div className="muted ssub" style={{ marginTop: 14 }}>Added {new Date(e.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</div>}
      <div className="row-actions"><button onClick={() => onEdit(e)}>Edit</button></div>
    </div>
  );
}
