import { useMemo, useState } from "react";
import { Amt } from "../components/Amt";
import { useAllEntries, useCategories } from "../data/hooks";
import type { Category } from "../data/db";
import { monthLong, monthShort, shiftMonth, thisMonth } from "../logic/dates";
import { inrShort } from "../logic/money";
import { live } from "../logic/totals";

type Period = "6" | "12" | "year" | "all";
interface MonthSum { everyday: number; invest: number; received: number }
const NONE = "__none";

/** Round a step up to 1, 2 or 5 × 10^n so the axis reads cleanly. */
function niceStep(max: number, lines = 4) {
  const raw = max / lines;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
}

export function InsightsPage() {
  const entries = useAllEntries();
  const categories = useCategories();
  const cats = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const [period, setPeriod] = useState<Period>("12");
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const now = thisMonth();

  const months = useMemo(() => {
    let first: string;
    if (period === "year") first = `${now.slice(0, 4)}-01`;
    else if (period === "all") first = entries.filter(live).reduce((m, e) => (e.date.slice(0, 7) < m ? e.date.slice(0, 7) : m), now);
    else first = shiftMonth(now, -(Number(period) - 1));
    // Entries can be dated in the future (planned trips), so extend to the latest entry if it is in range.
    const last = entries.filter(live).reduce((m, e) => (e.date.slice(0, 7) > m ? e.date.slice(0, 7) : m), now);
    const end = period === "all" ? last : now;
    const out: string[] = [];
    for (let m = first; m <= end && out.length < 240; m = shiftMonth(m, 1)) out.push(m);
    return out;
  }, [period, entries, now]);

  const data = useMemo(() => {
    const per = new Map<string, MonthSum>(months.map((m) => [m, { everyday: 0, invest: 0, received: 0 }]));
    const byCat = new Map<string, Map<string, number>>(); // category → month → paise
    for (const e of entries) {
      if (!live(e) || (e.type !== "Outgoing" && e.type !== "Incoming")) continue;
      const m = e.date.slice(0, 7);
      const p = per.get(m);
      if (!p) continue;
      const c = e.categoryId ? cats.get(e.categoryId) : undefined;
      if (e.type === "Outgoing") { if (c?.countsAs === "investment") p.invest += e.amountPaise; else p.everyday += e.amountPaise; }
      else p.received += e.amountPaise;
      const key = c?.id ?? NONE;
      const mm = byCat.get(key) ?? new Map<string, number>();
      mm.set(m, (mm.get(m) ?? 0) + e.amountPaise);
      byCat.set(key, mm);
    }
    return { per, byCat };
  }, [entries, cats, months]);

  const focus = hover ?? picked;
  const sel = picked && data.per.has(picked) ? picked : null;
  const inScope = (m: string) => (sel ? m === sel : true);
  const sum = (mm: Map<string, number> | undefined) => [...(mm?.entries() ?? [])].reduce((a, [m, v]) => a + (inScope(m) ? v : 0), 0);

  const tot = [...data.per.values()].reduce((a, p) => ({ everyday: a.everyday + p.everyday, invest: a.invest + p.invest, received: a.received + p.received }), { everyday: 0, invest: 0, received: 0 });
  const elapsed = months.filter((m) => m <= now);
  const avg = elapsed.length ? elapsed.reduce((a, m) => a + data.per.get(m)!.everyday, 0) / elapsed.length : 0;
  const cur = data.per.get(now)?.everyday ?? 0;
  const prev = data.per.get(shiftMonth(now, -1))?.everyday ?? 0;
  const busiest = [...data.per.entries()].sort((a, b) => b[1].everyday - a[1].everyday)[0];

  // Chart scale
  const top = Math.max(1, ...[...data.per.values()].map((p) => Math.max(p.everyday + p.invest, p.received)));
  const step = niceStep(top);
  const ceil = step * Math.ceil(top / step);
  const ticks = Array.from({ length: Math.round(ceil / step) + 1 }, (_, i) => i * step);
  const pct = (v: number) => `${(v / ceil) * 100}%`;

  const rows = (kind: Category["kind"], countsAs?: "investment" | "everyday") => {
    const list = categories.filter((c) => !c.deletedAt && c.kind === kind && (countsAs === undefined || (c.countsAs === "investment") === (countsAs === "investment")))
      .map((c) => ({ id: c.id, label: c.name, emoji: c.emoji, color: c.color, v: sum(data.byCat.get(c.id)), byM: data.byCat.get(c.id) }));
    if (kind === "spend" && countsAs !== "investment") {
      // Uncategorised outgoing entries
      const none = new Map<string, number>();
      for (const e of entries) if (live(e) && e.type === "Outgoing" && !e.categoryId && data.per.has(e.date.slice(0, 7))) none.set(e.date.slice(0, 7), (none.get(e.date.slice(0, 7)) ?? 0) + e.amountPaise);
      if (none.size) list.push({ id: NONE, label: "No category", emoji: "❔", color: "#94a3b8", v: sum(none), byM: none });
    }
    return list.sort((a, b) => b.v - a.v);
  };
  const everydayRows = rows("spend", "everyday");
  const investRows = rows("spend", "investment");
  const incomeRows = rows("income");
  const scopeLabel = sel ? `${monthLong(sel)} ${sel.slice(0, 4)}` : periodLabel(period, months);
  const nMonths = sel ? 1 : Math.max(1, elapsed.length);

  const catTable = (list: ReturnType<typeof rows>, total: number, empty: string) => {
    const active = list.filter((r) => r.v > 0);
    const zero = list.filter((r) => r.v === 0);
    const max = active[0]?.v ?? 1;
    return (<>
      {active.length === 0 && <div className="muted ins-empty">{empty}</div>}
      {active.length > 0 && <div className="ins-cats" role="table" aria-label="By category">
        <div className="ins-cat head" role="row"><span role="columnheader">Category</span><span /><span role="columnheader">Total</span><span role="columnheader">Share</span>{!sel && <span role="columnheader">Per month</span>}</div>
        {active.map((r) => {
          const prevV = sel ? r.byM?.get(shiftMonth(sel, -1)) ?? 0 : 0;
          return (
            <div className="ins-cat" role="row" key={r.id}>
              <span className="ell" role="cell"><span className="ins-emo">{r.emoji ?? "•"}</span>{r.label}</span>
              <span className="track" aria-hidden><span style={{ width: `${(r.v / max) * 100}%`, background: r.color || "var(--accent)" }} /></span>
              <span role="cell" className="r"><Amt v={r.v} /></span>
              <span role="cell" className="r muted num">{total ? Math.round((r.v / total) * 100) : 0}%</span>
              {!sel ? <span role="cell" className="r muted"><Amt v={Math.round(r.v / nMonths)} /></span>
                : <span role="cell" className={`r num ins-delta ${r.v > prevV ? "up" : "down"}`} title="Change from the month before">{prevV ? `${r.v >= prevV ? "+" : "−"}${Math.round(Math.abs(r.v - prevV) / prevV * 100)}%` : "new"}</span>}
            </div>);
        })}
      </div>}
      {zero.length > 0 && active.length > 0 && <div className="muted ins-zero">Nothing in {zero.map((z) => z.label).join(", ")}</div>}
    </>);
  };

  const fm = focus ? data.per.get(focus) : undefined;
  return (
    <>
      <div className="ins-top">
        <div className="seg ins-period" role="radiogroup" aria-label="Period">
          {([["6", "6 months"], ["12", "12 months"], ["year", "This year"], ["all", "All time"]] as const).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={period === v} className={period === v ? "on" : ""} onClick={() => { setPeriod(v); setPicked(null); }}>{l}</button>))}
        </div>
      </div>

      <section className="ins-stats">
        <div className="ins-stat"><span className="label">Everyday spending</span><b><Amt v={tot.everyday} /></b><small className="muted">{periodLabel(period, months)}</small></div>
        <div className="ins-stat"><span className="label">Average per month</span><b><Amt v={Math.round(avg)} /></b><small className="muted">everyday, over {elapsed.length} month{elapsed.length === 1 ? "" : "s"}</small></div>
        <div className="ins-stat"><span className="label">This month so far</span><b><Amt v={cur} /></b>
          <small className={cur > avg ? "ins-delta up" : "ins-delta down"}>{avg ? `${cur >= avg ? "+" : "−"}${Math.round(Math.abs(cur - avg) / avg * 100)}% vs average` : "—"}{prev ? <span className="muted"> · last month <Amt v={prev} className="" /></span> : null}</small></div>
        <div className="ins-stat"><span className="label">Investments</span><b><Amt v={tot.invest} /></b><small className="muted">kept apart from everyday spending</small></div>
        <div className="ins-stat"><span className="label">Received</span><b className="in"><Amt v={tot.received} /></b><small className="muted">{busiest && busiest[1].everyday > 0 ? <>Biggest month: {monthShort(busiest[0])} {busiest[0].slice(2, 4)}</> : " "}</small></div>
      </section>

      <div className="card">
        <div className="ins-chart-head">
          <h3>Month by month</h3>
          <div className="legend"><span><i style={{ background: "var(--danger)" }} />Everyday</span><span><i style={{ background: "var(--warn)" }} />Investments</span><span><i style={{ background: "var(--in)" }} />Received</span></div>
        </div>
        <div className="ins-readout" aria-live="polite">
          {fm && focus ? <><b>{monthLong(focus)} {focus.slice(0, 4)}</b><span>Everyday <Amt v={fm.everyday} className="num" /></span><span>Investments <Amt v={fm.invest} className="num" /></span><span>Received <Amt v={fm.received} className="num" /></span>{picked && !hover && <button className="link" onClick={() => setPicked(null)}>Show whole period</button>}</>
            : <span className="muted">Tap or hover a month to see its numbers. Tap to filter the categories below to that month.</span>}
        </div>
        <div className="ins-chart">
          <div className="ins-y" aria-hidden>{ticks.map((t) => <span key={t} style={{ bottom: pct(t) }}>{inrShort(t * 1)}</span>)}</div>
          <div className="ins-plot-wrap">
            <div className="ins-plot" style={{ minWidth: months.length > 12 ? months.length * 30 : undefined }}>
              {ticks.map((t) => <i key={t} className="ins-grid" style={{ bottom: `calc(30px + (100% - 30px) * ${t / ceil})` }} />)}
              {months.map((m) => { const p = data.per.get(m)!; return (
                <button key={m} className={`ins-col ${focus === m ? "on" : ""} ${m > now ? "future" : ""}`} aria-pressed={picked === m}
                  aria-label={`${monthLong(m)} ${m.slice(0, 4)}: everyday ${inrShort(p.everyday)}, investments ${inrShort(p.invest)}, received ${inrShort(p.received)}`}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setHover(m)} onPointerLeave={() => setHover(null)}
                  onClick={() => setPicked(picked === m ? null : m)}>
                  <span className="ins-bars">
                    <span className="ins-stack" style={{ height: pct(p.everyday + p.invest) }}>
                      <span className="inv" style={{ flex: p.invest }} /><span className="ev" style={{ flex: p.everyday }} /></span>
                    <span className="ins-in" style={{ height: pct(p.received) }} />
                  </span>
                  <span className="ins-x">{monthShort(m)}{(m.endsWith("-01") || m === months[0]) && <em>{m.slice(0, 4)}</em>}</span>
                </button>); })}
            </div>
          </div>
        </div>
      </div>

      <div className="insights-grid">
        <div className="card"><h3>Everyday spending by category <span className="muted ins-scope">· {scopeLabel}</span></h3>
          {catTable(everydayRows, everydayRows.reduce((a, r) => a + r.v, 0), "No everyday spending in this period.")}</div>
        <div>
          <div className="card"><h3>Investments <span className="muted ins-scope">· {scopeLabel}</span></h3>
            {catTable(investRows, investRows.reduce((a, r) => a + r.v, 0), "No investments in this period.")}
            <div className="muted ins-note">Categories set to “Investment” in Settings › Categories are shown here and left out of everyday spending.</div></div>
          <div className="card"><h3>Received by category <span className="muted ins-scope">· {scopeLabel}</span></h3>
            {catTable(incomeRows, incomeRows.reduce((a, r) => a + r.v, 0), "Nothing received in this period.")}</div>
        </div>
      </div>
    </>
  );
}

function periodLabel(p: Period, months: string[]) {
  if (p === "6") return "last 6 months";
  if (p === "12") return "last 12 months";
  if (p === "year") return `${months[0]?.slice(0, 4)} so far`;
  return months.length ? `since ${monthShort(months[0])} ${months[0].slice(0, 4)}` : "all time";
}
