import { useEffect, useMemo, useRef, useState } from "react";
import { useDesktop } from "../data/useDesktop";
import { isoDate, pad, shiftMonth, thisMonth, today } from "../logic/dates";
import { Icon } from "./Icon";

export interface Range { from: string; to: string } // ISO dates, inclusive

const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const monthTitle = (m: string) => new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const lastDay = (m: string) => `${m}-${pad(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate())}`;
export const rangeLabel = (r: Range) => {
  const f = (d: string, y: boolean) => new Date(d + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(y ? { year: "numeric" } : {}) });
  return r.from === r.to ? f(r.from, true) : `${f(r.from, r.from.slice(0, 4) !== r.to.slice(0, 4))} – ${f(r.to, true)}`;
};

function presets(): [string, Range][] {
  const t = today(), m = thisMonth(), y = +t.slice(0, 4);
  const fy = +t.slice(5, 7) >= 4 ? y : y - 1; // Indian financial year starts 1 April
  return [
    ["This month", { from: `${m}-01`, to: t }],
    ["Last month", { from: `${shiftMonth(m, -1)}-01`, to: lastDay(shiftMonth(m, -1)) }],
    ["Last 3 months", { from: `${shiftMonth(m, -2)}-01`, to: t }],
    ["Last 30 days", { from: isoDate(new Date(Date.now() - 29 * 864e5)), to: t }],
    [`FY ${fy}–${String(fy + 1).slice(2)}`, { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }],
    [`FY ${fy - 1}–${String(fy).slice(2)}`, { from: `${fy - 1}-04-01`, to: `${fy}-03-31` }],
    [`${y - 1}`, { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` }],
  ];
}

export function MonthGrid({ m, start, end, hover, onPick, onHover }: {
  m: string; start: string | null; end: string | null; hover: string | null; onPick: (d: string) => void; onHover: (d: string | null) => void;
}) {
  const first = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const days = +lastDay(m).slice(8);
  const t = today();
  const tail = end ?? (start && hover ? hover : null);
  const [lo, hi] = start && tail ? (tail < start ? [tail, start] : [start, tail]) : [start, start];
  return (
    <div className="drp-month">
      <div className="drp-week" aria-hidden>{WEEK.map((w) => <span key={w}>{w}</span>)}</div>
      <div className="drp-days" role="grid" aria-label={monthTitle(m)}>
        {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = `${m}-${pad(i + 1)}`;
          const edge = d === lo || d === hi;
          const inside = lo && hi && d > lo && d < hi;
          return (
            <button key={d} type="button" role="gridcell" aria-selected={!!(edge || inside)} aria-label={new Date(d + "T00:00").toDateString()}
              className={`drp-day ${edge ? "edge" : ""} ${d === lo ? "lo" : ""} ${d === hi ? "hi" : ""} ${inside ? "in" : ""} ${d === t ? "today" : ""}`}
              onClick={() => onPick(d)} onMouseEnter={() => onHover(d)} onMouseLeave={() => onHover(null)}>{i + 1}</button>);
        })}
      </div>
    </div>
  );
}

/** A button that opens a calendar for picking a from–to date range, with quick presets. */
export function DateRangePicker({ value, onChange, active }: { value: Range | null; onChange: (r: Range) => void; active: boolean }) {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<string | null>(value?.from ?? null);
  const [end, setEnd] = useState<string | null>(value?.to ?? null);
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState((value?.to ?? today()).slice(0, 7));
  const wrap = useRef<HTMLDivElement>(null);
  const shown = desktop ? [shiftMonth(view, -1), view] : [view];
  const pre = useMemo(presets, [open]);

  useEffect(() => {
    if (!open) return;
    setStart(value?.from ?? null); setEnd(value?.to ?? null); setView((value?.to ?? today()).slice(0, 7));
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (d: string) => {
    if (!start || end) { setStart(d); setEnd(null); return; }
    if (d < start) { setEnd(start); setStart(d); } else setEnd(d);
  };
  const apply = (r: Range) => { onChange(r); setOpen(false); };
  const ready = !!(start && end);
  const fmt = (d: string | null, ph: string) => (d ? new Date(d + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ph);

  return (
    <div className="drp" ref={wrap}>
      <button type="button" className={`drp-btn ${active ? "on" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon n="cal" />{active && value ? rangeLabel(value) : "Custom"}
      </button>
      {open && <>
        {!desktop && <div className="scrim dim" onClick={() => setOpen(false)} />}
        <div className="drp-pop" role="dialog" aria-label="Choose a date range">
          <div className="drp-head">
            <div className={`drp-end ${!start || end ? "" : "wait"}`}><small>From</small><b>{fmt(start, "Pick a day")}</b></div>
            <span className="muted">→</span>
            <div className={`drp-end ${start && !end ? "wait" : ""}`}><small>To</small><b>{fmt(end, start ? "Pick the last day" : "—")}</b></div>
          </div>
          <div className="drp-body">
            <div className="drp-presets" role="list" aria-label="Quick ranges">
              {pre.map(([l, r]) => <button key={l} type="button" className={start === r.from && end === r.to ? "on" : ""} onClick={() => { setStart(r.from); setEnd(r.to); setView(r.to.slice(0, 7)); }}>{l}</button>)}
            </div>
            <div className="drp-cal">
              <div className="drp-nav">
                <button type="button" aria-label="Previous month" onClick={() => setView(shiftMonth(view, -1))}><Icon n="left" /></button>
                <div className="drp-titles">{shown.map((m) => <b key={m}>{monthTitle(m)}</b>)}</div>
                <button type="button" aria-label="Next month" className="flip" onClick={() => setView(shiftMonth(view, 1))}><Icon n="left" /></button>
              </div>
              <div className="drp-months">{shown.map((m) => <MonthGrid key={m} m={m} start={start} end={end} hover={hover} onPick={pick} onHover={setHover} />)}</div>
            </div>
          </div>
          <div className="drp-foot">
            <button type="button" className="ghost" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="primary" disabled={!ready} onClick={() => ready && apply({ from: start!, to: end! })}>Show this range</button>
          </div>
        </div>
      </>}
    </div>
  );
}
