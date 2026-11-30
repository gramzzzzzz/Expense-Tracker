import { useMemo, useState } from "react";
import { Amt } from "../components/Amt";
import { DateRangePicker, rangeLabel, type Range } from "../components/DateRangePicker";
import { useAllEntries, useCategories } from "../data/hooks";
import type { Category, Entry, Tag } from "../data/db";
import { Sheet } from "../components/Sheet";
import { EntryRow } from "../components/EntryRow";
import { useAccountMap, useLinkMap, usePendingIds, useTags } from "../data/hooks";
import { dayLabel } from "../logic/dates";
import { inr } from "../logic/money";
import { monthLong, monthShort, shiftMonth, thisMonth } from "../logic/dates";
import { inrShort } from "../logic/money";
import { live } from "../logic/totals";

type Period = "6" | "12" | "year" | "all" | "custom";
interface MonthSum { everyday: number; invest: number; received: number }
const NONE = "__none";

/** Round a step up to 1, 2 or 5 × 10^n so the axis reads cleanly. */
function niceStep(max: number, lines = 4) {
  const raw = max / lines;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
}

interface Drill { id: string; label: string; emoji?: string; group: "expense" | "investment" | "income" }

export function InsightsPage({ onEdit }: { onEdit: (e: Entry) => void }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const entries = useAllEntries();
  const categories = useCategories();
  const cats = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const [period, setPeriod] = useState<Period>("12");
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [custom, setCustom] = useState<Range | null>(null);
  const now = thisMonth();

  // The period as an inclusive date range; months are the calendar months it touches.
  const range = useMemo<Range>(() => {
    const dates = entries.filter(live).map((e) => e.date).sort();
    if (period === "custom" && custom) return custom;
    const endOfNow = `${now}-31`;
    if (period === "year") return { from: `${now.slice(0, 4)}-01-01`, to: endOfNow };
    // Entries can be dated in the future (planned trips): "All time" runs to the latest one.
    if (period === "all") return { from: dates[0] && dates[0] < `${now}-01` ? dates[0] : `${now}-01`, to: dates.at(-1) && dates.at(-1)! > endOfNow ? dates.at(-1)! : endOfNow };
    const n = period === "6" ? 6 : 12;
    return { from: `${shiftMonth(now, -(n - 1))}-01`, to: endOfNow };
  }, [period, custom, entries, now]);
  const months = useMemo(() => {
    const out: string[] = [];
    for (let m = range.from.slice(0, 7); m <= range.to.slice(0, 7) && out.length < 240; m = shiftMonth(m, 1)) out.push(m);
    return out;
  }, [range]);

  const data = useMemo(() => {
    const per = new Map<string, MonthSum>(months.map((m) => [m, { everyday: 0, invest: 0, received: 0 }]));
    const byCat = new Map<string, Map<string, number>>(); // category → month → paise
    for (const e of entries) {
      if (!live(e) || (e.type !== "Outgoing" && e.type !== "Incoming") || e.date < range.from || e.date > range.to) continue;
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
  }, [entries, cats, months, range]);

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
      for (const e of entries) if (live(e) && e.type === "Outgoing" && !e.categoryId && e.date >= range.from && e.date <= range.to) none.set(e.date.slice(0, 7), (none.get(e.date.slice(0, 7)) ?? 0) + e.amountPaise);
      if (none.size) list.push({ id: NONE, label: "No category", emoji: "❔", color: "#94a3b8", v: sum(none), byM: none });
    }
    return list.sort((a, b) => b.v - a.v);
  };
  const everydayRows = rows("spend", "everyday");
  const investRows = rows("spend", "investment");
  const incomeRows = rows("income");
  const pLabel = period === "custom" && custom ? rangeLabel(custom) : periodLabel(period, months);
  const days = Math.max(1, Math.round((Date.parse(range.to) - Date.parse(range.from)) / 864e5) + 1);
  const scopeLabel = sel ? `${monthLong(sel)} ${sel.slice(0, 4)}` : pLabel;
  const nMonths = sel ? 1 : Math.max(1, elapsed.length);

  const catTable = (list: ReturnType<typeof rows>, total: number, empty: string, group: Drill["group"]) => {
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
            <button type="button" className="ins-cat" role="row" key={r.id} aria-label={`Show ${r.label} entries`} onClick={() => setDrill({ id: r.id, label: r.label, emoji: r.emoji, group })}>
              <span className="ell" role="cell"><span className="ins-emo">{r.emoji ?? "•"}</span>{r.label}</span>
              <span className="track" aria-hidden><span style={{ width: `${(r.v / max) * 100}%`, background: r.color || "var(--accent)" }} /></span>
              <span role="cell" className="r"><Amt v={r.v} /></span>
              <span role="cell" className="r muted num">{total ? Math.round((r.v / total) * 100) : 0}%</span>
              {!sel ? <span role="cell" className="r muted"><Amt v={Math.round(r.v / nMonths)} /></span>
                : <span role="cell" className={`r num ins-delta ${r.v > prevV ? "up" : "down"}`} title="Change from the month before">{prevV ? `${r.v >= prevV ? "+" : "−"}${Math.round(Math.abs(r.v - prevV) / prevV * 100)}%` : "new"}</span>}
            </button>);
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
        <DateRangePicker value={custom} active={period === "custom"} onChange={(r) => { setCustom(r); setPeriod("custom"); setPicked(null); }} />
      </div>

      <section className="ins-stats">
        <div className="ins-stat"><span className="label">Expenses</span><b><Amt v={tot.everyday} /></b><small className="muted">{pLabel}</small></div>
        <div className="ins-stat"><span className="label">Average per month</span><b><Amt v={Math.round(avg)} /></b><small className="muted">expenses, over {elapsed.length} month{elapsed.length === 1 ? "" : "s"}</small></div>
        {period === "custom" && !months.includes(now) ? <div className="ins-stat"><span className="label">Average per day</span><b><Amt v={Math.round(tot.everyday / days)} /></b><small className="muted">expenses, over {days} day{days === 1 ? "" : "s"}</small></div> :
        <div className="ins-stat"><span className="label">This month so far</span><b><Amt v={cur} /></b>
          <small className={cur > avg ? "ins-delta up" : "ins-delta down"}>{avg ? `${cur >= avg ? "+" : "−"}${Math.round(Math.abs(cur - avg) / avg * 100)}% vs average` : "—"}{prev ? <span className="muted"> · last month <Amt v={prev} className="" /></span> : null}</small></div>}
        <div className="ins-stat"><span className="label">Investments</span><b><Amt v={tot.invest} /></b><small className="muted">not counted in expenses</small></div>
        <div className="ins-stat"><span className="label">Received</span><b className="in"><Amt v={tot.received} /></b><small className="muted">{busiest && busiest[1].everyday > 0 ? <>Biggest month: {monthShort(busiest[0])} {busiest[0].slice(2, 4)}</> : " "}</small></div>
      </section>

      <div className="card">
        <div className="ins-chart-head">
          <h3>Month by month</h3>
          <div className="legend"><span><i style={{ background: "var(--danger)" }} />Expenses</span><span><i style={{ background: "var(--warn)" }} />Investments</span><span><i style={{ background: "var(--in)" }} />Received</span></div>
        </div>
        <div className="ins-readout" aria-live="polite">
          {fm && focus ? <><b>{monthLong(focus)} {focus.slice(0, 4)}</b><span>Expenses <Amt v={fm.everyday} className="num" /></span><span>Investments <Amt v={fm.invest} className="num" /></span><span>Received <Amt v={fm.received} className="num" /></span>{picked && !hover && <button className="link" onClick={() => setPicked(null)}>Show whole period</button>}</>
            : <span className="muted">Tap or hover a month to see its numbers. Tap one to filter the categories below to that month.</span>}
        </div>
        <div className="ins-chart">
          <div className="ins-y" aria-hidden>{ticks.map((t) => <span key={t} style={{ bottom: pct(t) }}>{inrShort(t * 1)}</span>)}</div>
          <div className="ins-plot-wrap">
            <div className="ins-plot" style={{ minWidth: months.length > 12 ? months.length * 30 : undefined }}>
              {ticks.map((t) => <i key={t} className="ins-grid" style={{ bottom: `calc(30px + (100% - 30px) * ${t / ceil})` }} />)}
              {months.map((m) => { const p = data.per.get(m)!; return (
                <button key={m} className={`ins-col ${focus === m ? "on" : ""} ${m > now ? "future" : ""}`} aria-pressed={picked === m}
                  aria-label={`${monthLong(m)} ${m.slice(0, 4)}: expenses ${inrShort(p.everyday)}, investments ${inrShort(p.invest)}, received ${inrShort(p.received)}`}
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
        {drill && <DrillSheet drill={drill} from={sel ? `${sel}-01` : range.from} to={sel ? `${sel}-31` : range.to} scope={scopeLabel}
          onClose={() => setDrill(null)} onEdit={(e) => { setDrill(null); onEdit(e); }} />}
        <div className="card"><h3>Expenses by category <span className="muted ins-scope">· {scopeLabel}</span></h3>
          {catTable(everydayRows, everydayRows.reduce((a, r) => a + r.v, 0), "No expenses in this period.", "expense")}</div>
        <div>
          <div className="card"><h3>Investments <span className="muted ins-scope">· {scopeLabel}</span></h3>
            {catTable(investRows, investRows.reduce((a, r) => a + r.v, 0), "No investments in this period.", "investment")}
            <div className="muted ins-note">Categories set to “Investment” in Settings › Categories are shown here and not counted in expenses.</div></div>
          <div className="card"><h3>Received by category <span className="muted ins-scope">· {scopeLabel}</span></h3>
            {catTable(incomeRows, incomeRows.reduce((a, r) => a + r.v, 0), "Nothing received in this period.", "income")}</div>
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

/** Every entry behind one category row in Insights: same dates (or the picked month), same kind, that category. */
function DrillSheet({ drill, from, to, scope, onClose, onEdit }: { drill: Drill; from: string; to: string; scope: string; onClose: () => void; onEdit: (e: Entry) => void }) {
  const entries = useAllEntries();
  const categories = useCategories();
  const cats = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accts = useAccountMap();
  const pending = usePendingIds();
  const links = useLinkMap("entryTag");
  const tags = useTags();
  const list = useMemo(() => entries.filter((e) => live(e) && e.date >= from && e.date <= to
    && e.type === (drill.group === "income" ? "Incoming" : "Outgoing")
    && (drill.id === NONE ? !e.categoryId : e.categoryId === drill.id))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "")), [entries, from, to, drill]);
  const total = list.reduce((a, e) => a + e.amountPaise, 0);
  const days = [...new Set(list.map((e) => e.date))];
  const what = drill.group === "income" ? "Received" : drill.group === "investment" ? "Invested" : "Spent";
  return (
    <Sheet label={`${drill.label} entries`} onClose={onClose} className="drill">
      <div className="drill-head"><span className="drill-ic">{drill.emoji ?? "•"}</span>
        <div style={{ flex: 1, minWidth: 0 }}><b>{drill.label}</b><div className="muted ssub">{drill.group === "income" ? "Received" : drill.group === "investment" ? "Investments" : "Expenses"} · {scope}</div></div></div>
      <div className="drill-sum"><div><span className="label">{what}</span><b className={`num ${drill.group === "income" ? "in-text" : ""}`}>{inr(total)}</b></div>
        <div className="muted">{list.length} entr{list.length === 1 ? "y" : "ies"}{list.length ? ` · average ${inr(Math.round(total / list.length))}` : ""}</div></div>
      {!list.length && <div className="empty">No entries.</div>}
      {days.map((d) => (
        <div key={d}><div className="day"><span>{dayLabel(d)} {d.slice(0, 4)}</span><span className="num">{inr(list.filter((e) => e.date === d).reduce((a, e) => a + e.amountPaise, 0))}</span></div>
          <div className="list">{list.filter((e) => e.date === d).map((e) => <EntryRow key={e.id} e={e} cats={cats} accts={accts} pending={pending.has(e.id)}
            tags={(links.get(e.id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[]} onClick={() => onEdit(e)} />)}</div></div>))}
    </Sheet>
  );
}
