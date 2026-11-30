import { useMemo, useState } from "react";
import { Amt } from "../components/Amt";
import { DateRangePicker, rangeLabel } from "../components/DateRangePicker";
import { drillEntries, NONE, sumIn, summarize, type Group, type Range } from "../logic/insights";
import { useAllEntries, useCategories } from "../data/hooks";
import type { Entry, Tag } from "../data/db";
import { Sheet } from "../components/Sheet";
import { EntryRow } from "../components/EntryRow";
import { EntryDetail } from "../components/EntryDetail";
import { Icon } from "../components/Icon";
import { useDesktop } from "../data/useDesktop";
import { useAccountMap, useLinkMap, usePendingIds, useTags } from "../data/hooks";
import { dayLabel } from "../logic/dates";
import { inr } from "../logic/money";
import { monthLong, monthShort, shiftMonth, thisMonth } from "../logic/dates";
import { inrShort } from "../logic/money";
import { live } from "../logic/totals";

type Period = "6" | "12" | "year" | "all" | "custom";

/** Round a step up to 1, 2 or 5 × 10^n so the axis reads cleanly. */
function niceStep(max: number, lines = 4) {
  const raw = max / lines;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
}

interface Drill { id: string; label: string; emoji?: string; group: Group }

export function InsightsPage({ onEdit }: { onEdit: (e: Entry) => void }) {
  const [drill, setDrill] = useState<Drill | null>(null);
  const entries = useAllEntries();
  const categories = useCategories(true); // archived ones too: old entries still use them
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
  const data = useMemo(() => summarize(entries, cats, range, now), [entries, cats, range, now]);
  const { months, per, tot, avg, avgDone, cur, prev, topReceived } = data;
  const elapsed = { length: data.elapsed };

  const focus = hover ?? picked;
  const sel = picked && per.has(picked) ? picked : null;

  // Chart scale
  const top = Math.max(1, ...[...per.values()].map((p) => Math.max(p.expense + p.invest, p.received)));
  const step = niceStep(top);
  const ceil = step * Math.ceil(top / step);
  const ticks = Array.from({ length: Math.round(ceil / step) + 1 }, (_, i) => i * step);
  const pct = (v: number) => `${(v / ceil) * 100}%`;

  // One table per group. Rows: every category that has money in this group, plus (as "Nothing in …") the group's usual categories with none.
  const rows = (g: Group) => {
    const usual = categories.filter((c) => !c.deletedAt && !c.archived && (g === "income" ? c.kind === "income" : c.kind === "spend" && (c.countsAs === "investment") === (g === "investment")));
    const keys = [...new Set([...data.by[g].keys(), ...usual.map((c) => c.id)])];
    return keys.map((k) => {
      const c = k === NONE ? undefined : cats.get(k);
      const byM = data.by[g].get(k);
      return { id: k, label: c ? c.name + (c.archived ? " (archived)" : "") : "No category", emoji: c ? c.emoji : "❔", color: c?.color ?? "#94a3b8", v: sumIn(byM, months, sel), byM };
    }).sort((a, b) => b.v - a.v);
  };
  const everydayRows = rows("expense");
  const investRows = rows("investment");
  const incomeRows = rows("income");
  const pLabel = period === "custom" && custom ? rangeLabel(custom) : periodLabel(period, months);
  const days = data.days;
  const scopeLabel = sel ? `${monthLong(sel)} ${sel.slice(0, 4)}` : pLabel;
  const nMonths = sel ? 1 : Math.max(1, elapsed.length);

  const catTable = (list: ReturnType<typeof rows>, total: number, empty: string, group: Group) => {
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

  const fm = focus ? per.get(focus) : undefined;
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
        <div className="ins-stat"><span className="label">Expenses</span><b><Amt v={tot.expense} /></b><small className="muted">{pLabel}</small></div>
        <div className="ins-stat"><span className="label">Average per month</span><b><Amt v={Math.round(avg)} /></b><small className="muted">expenses, over {elapsed.length} month{elapsed.length === 1 ? "" : "s"}</small></div>
        {period === "custom" && !months.includes(now) ? <div className="ins-stat"><span className="label">Average per day</span><b><Amt v={Math.round(tot.expense / days)} /></b><small className="muted">expenses, over {days} day{days === 1 ? "" : "s"}</small></div> :
        <div className="ins-stat"><span className="label">This month so far</span><b><Amt v={cur} /></b>
          <small className={cur > avgDone ? "ins-delta up" : "ins-delta down"}>{avgDone ? `${cur >= avgDone ? "+" : "−"}${Math.round(Math.abs(cur - avgDone) / avgDone * 100)}% vs earlier months` : "No earlier months to compare"}{prev ? <span className="muted"> · last month <Amt v={prev} className="" /></span> : null}</small></div>}
        <div className="ins-stat"><span className="label">Investments</span><b><Amt v={tot.invest} /></b><small className="muted">not counted in expenses</small></div>
        <div className="ins-stat"><span className="label">Received</span><b className="in"><Amt v={tot.received} /></b><small className="muted">{topReceived && months.length > 1 ? <>Most in {monthShort(topReceived[0])} {topReceived[0].slice(0, 4)}: <Amt v={topReceived[1]} className="" /></> : " "}</small></div>
      </section>

      <div className="card">
        <div className="ins-chart-head">
          <h3>Month by month</h3>
          <div className="legend"><span><i style={{ background: "var(--danger)" }} />Expenses</span><span><i style={{ background: "var(--warn)" }} />Investments</span><span><i style={{ background: "var(--in)" }} />Received</span></div>
        </div>
        <div className="ins-readout" aria-live="polite">
          {fm && focus ? <><b>{monthLong(focus)} {focus.slice(0, 4)}</b><span>Expenses <Amt v={fm.expense} className="num" /></span><span>Investments <Amt v={fm.invest} className="num" /></span><span>Received <Amt v={fm.received} className="num" /></span>{picked && !hover && <button className="link" onClick={() => setPicked(null)}>Show whole period</button>}</>
            : <span className="muted">Tap or hover a month to see its numbers. Tap one to filter the categories below to that month.</span>}
        </div>
        <div className="ins-chart">
          <div className="ins-y" aria-hidden>{ticks.map((t) => <span key={t} style={{ bottom: pct(t) }}>{inrShort(t * 1)}</span>)}</div>
          <div className="ins-plot-wrap">
            <div className="ins-plot" style={{ minWidth: months.length > 12 ? months.length * 30 : undefined }}>
              {ticks.map((t) => <i key={t} className="ins-grid" style={{ bottom: `calc(30px + (100% - 30px) * ${t / ceil})` }} />)}
              {months.map((m) => { const p = per.get(m)!; return (
                <button key={m} className={`ins-col ${focus === m ? "on" : ""} ${m > now ? "future" : ""}`} aria-pressed={picked === m}
                  aria-label={`${monthLong(m)} ${m.slice(0, 4)}: expenses ${inrShort(p.expense)}, investments ${inrShort(p.invest)}, received ${inrShort(p.received)}`}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setHover(m)} onPointerLeave={() => setHover(null)}
                  onClick={() => setPicked(picked === m ? null : m)}>
                  <span className="ins-bars">
                    <span className="ins-stack" style={{ height: pct(p.expense + p.invest) }}>
                      <span className="inv" style={{ flex: p.invest }} /><span className="ev" style={{ flex: p.expense }} /></span>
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

/** Every entry behind one category row in Insights: same dates (or the picked month), same kind, that category.
 * Tapping an entry shows its details next to the list (desktop) or in place of it (phone), with Close and Edit. */
function DrillSheet({ drill, from, to, scope, onClose, onEdit }: { drill: Drill; from: string; to: string; scope: string; onClose: () => void; onEdit: (e: Entry) => void }) {
  const entries = useAllEntries();
  const categories = useCategories(true);
  const cats = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accts = useAccountMap();
  const pending = usePendingIds();
  const links = useLinkMap("entryTag");
  const tags = useTags();
  const desktop = useDesktop();
  const [open, setOpen] = useState<string | null>(null);
  const list = useMemo(() => drillEntries(entries, cats, drill.group, drill.id, from, to), [entries, cats, drill, from, to]);
  const total = list.reduce((a, e) => a + e.amountPaise, 0);
  const days = [...new Set(list.map((e) => e.date))];
  const what = drill.group === "income" ? "Received" : drill.group === "investment" ? "Invested" : "Spent";
  const tagsOf = (id: string) => (links.get(id) ?? []).map((t) => tags.find((x) => x.id === t)).filter(Boolean) as Tag[];
  const shown = open && list.some((e) => e.id === open) ? open : null;
  const listView = (
    <div className="drill-list">
      <div className="drill-head"><span className="drill-ic">{drill.emoji ?? "•"}</span>
        <div style={{ flex: 1, minWidth: 0 }}><b>{drill.label}</b><div className="muted ssub">{drill.group === "income" ? "Received" : drill.group === "investment" ? "Investments" : "Expenses"} · {scope}</div></div>
        <button className="iconbtn sm" aria-label="Close list" onClick={onClose}><Icon n="x" /></button></div>
      <div className="drill-sum"><div><span className="label">{what}</span><b className={`num ${drill.group === "income" ? "in-text" : ""}`}>{inr(total)}</b></div>
        <div className="muted">{list.length} entr{list.length === 1 ? "y" : "ies"}{list.length ? ` · average ${inr(Math.round(total / list.length))}` : ""}</div></div>
      {!list.length && <div className="empty">No entries.</div>}
      {days.map((d) => (
        <div key={d}><div className="day"><span>{dayLabel(d)} {d.slice(0, 4)}</span><span className="num">{inr(list.filter((e) => e.date === d).reduce((a, e) => a + e.amountPaise, 0))}</span></div>
          <div className="list">{list.filter((e) => e.date === d).map((e) => (
            <div key={e.id} className={`drill-row ${shown === e.id ? "on" : ""}`}>
              <EntryRow e={e} cats={cats} accts={accts} pending={pending.has(e.id)} tags={tagsOf(e.id)} onClick={() => setOpen(shown === e.id ? null : e.id)} /></div>))}</div></div>))}
    </div>);
  const detail = shown && <div className="drill-detail"><EntryDetail id={shown} tagsOf={tagsOf} onEdit={onEdit} onClose={() => setOpen(null)} /></div>;
  return (
    <Sheet label={`${drill.label} entries`} onClose={onClose} className={`drill ${desktop && shown ? "wide" : ""}`}>
      {desktop ? <div className={`drill-body ${shown ? "split" : ""}`}>{listView}{detail}</div> : (shown ? detail : listView)}
    </Sheet>
  );
}

