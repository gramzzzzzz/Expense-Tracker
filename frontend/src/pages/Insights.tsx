import { useMemo, useState } from "react";
import { useAllEntries, useCategoryMap } from "../data/hooks";
import { monthShort, shiftMonth, thisMonth } from "../logic/dates";
import { inr, inrShort } from "../logic/money";
import { live } from "../logic/totals";

export function InsightsPage() {
  const entries = useAllEntries();
  const cats = useCategoryMap();
  const [withInv, setWithInv] = useState(true);
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(thisMonth(), i - 11));
  const data = useMemo(() => {
    const per = new Map(months.map((m) => [m, { out: 0, inc: 0, inv: 0 }]));
    const byCat = new Map<string, number>();
    const byParty = new Map<string, number>();
    for (const e of entries) {
      if (!live(e)) continue;
      const p = per.get(e.date.slice(0, 7));
      if (!p) continue;
      const inv = e.categoryId && cats.get(e.categoryId)?.countsAs === "investment";
      if (e.type === "Outgoing") {
        p.out += e.amountPaise;
        if (inv) p.inv += e.amountPaise;
        if (withInv || !inv) {
          const c = e.categoryId ? cats.get(e.categoryId)?.name ?? "Other" : "No category";
          byCat.set(c, (byCat.get(c) ?? 0) + e.amountPaise);
          byParty.set(e.party || "—", (byParty.get(e.party || "—") ?? 0) + e.amountPaise);
        }
      } else if (e.type === "Incoming") p.inc += e.amountPaise;
    }
    return { per, byCat, byParty };
  }, [entries, cats, withInv]);
  const max = Math.max(1, ...[...data.per.values()].map((p) => Math.max(withInv ? p.out : p.out - p.inv, p.inc)));
  const list = (m: Map<string, number>) => {
    const arr = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const top = arr[0]?.[1] ?? 1;
    return arr.map(([k, v]) => <div className="hbar" key={k}><span className="ell">{k}</span><div className="track"><span style={{ width: `${(v / top) * 100}%`, background: "var(--accent)" }} /></div><span className="num">{inrShort(v)}</span></div>);
  };
  const tot = [...data.per.values()].reduce((a, p) => ({ out: a.out + p.out, inc: a.inc + p.inc, inv: a.inv + p.inv }), { out: 0, inc: 0, inv: 0 });
  return (
    <>
      <section className="summary"><div><div className="label">Last 12 months · spent</div><div className="big num">{inr(tot.out)}</div>
        <div className="split num">{inrShort(tot.out - tot.inv)} everyday · {inrShort(tot.inv)} investments · {inrShort(tot.inc)} received</div></div></section>
      <div className="seg" role="radiogroup" aria-label="Spending shown" style={{ gridTemplateColumns: "1fr 1fr", maxWidth: 420, marginBottom: 14 }}>
        <button role="radio" aria-checked={withInv} className={withInv ? "on" : ""} onClick={() => setWithInv(true)}>All spending</button>
        <button role="radio" aria-checked={!withInv} className={!withInv ? "on" : ""} onClick={() => setWithInv(false)}>Everyday only</button>
      </div>
      <div className="card"><h3>Month by month</h3>
        <div className="mchart" role="img" aria-label="Spent and received per month">
          {months.map((m) => { const p = data.per.get(m)!; return (
            <div key={m} className="mcol" title={`${m}: spent ${inr(p.out)}, received ${inr(p.inc)}`}>
              <div className="bars"><span className="b out" style={{ height: `${((withInv ? p.out : p.out - p.inv) / max) * 100}%` }} /><span className="b in" style={{ height: `${(p.inc / max) * 100}%` }} /></div>
              <small>{monthShort(m)[0]}</small></div>); })}
        </div>
        <div className="legend"><span><i style={{ background: "var(--danger)" }} />Spent</span><span><i style={{ background: "var(--in)" }} />Received</span></div></div>
      <div className="insights-grid"><div className="card"><h3>{withInv ? "Spending" : "Everyday spending"} by category</h3>{list(data.byCat)}</div>
      <div className="card"><h3>Top places and people{withInv ? "" : " (no investments)"}</h3>{list(data.byParty)}</div></div>
    </>
  );
}
