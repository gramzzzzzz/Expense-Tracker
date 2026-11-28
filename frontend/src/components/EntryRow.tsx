import type { Account, Category, Entry, Tag } from "../data/db";
import { formatMoney } from "../logic/currency";
import { inr } from "../logic/money";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";

export function TagPill({ t }: { t: Tag }) {
  return <span className="tagpill" style={{ ["--c" as string]: t.color ?? "#64748b" }}>{t.emoji} {t.name.split(" ")[0]}</span>;
}

export function EntryRow({ e, cats, accts, tags, pending, onClick }: {
  e: Entry; cats: Map<string, Category>; accts: Map<string, Account>; tags: Tag[]; pending: boolean; onClick: () => void;
}) {
  const xfer = e.type === "Internal Transfer";
  const cat = e.categoryId ? cats.get(e.categoryId) : undefined;
  const from = accts.get(e.accountId)?.name ?? "";
  const to = e.toAccountId ? accts.get(e.toAccountId)?.name : e.party;
  const sub = xfer ? `${from} → ${to ?? ""}` : e.breakdown?.[0]?.text || [e.means, from].filter(Boolean).join(" · ");
  const foreign = e.currency && e.currency !== "INR" && e.amountMinor;
  const sign = e.type === "Incoming" ? "+" : e.type === "Outgoing" ? "−" : "";
  return (
    <div className="tx" role="button" tabIndex={0} onClick={onClick} onKeyDown={(k) => k.key === "Enter" && onClick()}>
      {xfer ? <div className="av xf"><Icon n="swap" /></div> : <Avatar name={e.party || "?"} />}
      <div style={{ minWidth: 0 }}><div className="t">{xfer ? "Transfer" : e.party || "—"}</div>
        <div className="s">{pending && <span className="pend" title="Not synced yet" aria-label="Not synced yet" />}
          {cat && <span className="catdot" title={cat.name}>{cat.emoji}</span>}
          {tags.map((t) => <TagPill key={t.id} t={t} />)}<span className="ell">{sub}</span></div></div>
      <div className={`amt num ${e.type === "Incoming" ? "in" : xfer ? "xfer" : ""}`}>
        {e.amountPaise ? `${sign}${inr(e.amountPaise)}` : <span className="danger">Rate needed</span>}
        <small>{foreign ? `${formatMoney(e.amountMinor as number, e.currency!)}` : (e.means ?? "").replace(/net banking - bank transfer/i, "Net banking")}</small></div>
    </div>
  );
}
