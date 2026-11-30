import { useState } from "react";
import { pad, shiftMonth, today } from "../logic/dates";
import { Icon } from "./Icon";

const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthTitle = (m: string) => new Date(+m.slice(0, 4), +m.slice(5, 7) - 1, 1).toLocaleDateString("en-GB", { month: "long" });
const lastDay = (m: string) => `${m}-${pad(new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate())}`;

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
      <div className="drp-days" role="grid" aria-label={`${monthTitle(m)} ${m.slice(0, 4)}`}>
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


/**
 * Calendar with a quick jump: tap the month or year in the header to pick any month or year directly,
 * instead of clicking back one month at a time. `count` = months shown side by side (2 on desktop range picking).
 */
export function Calendar({ view, setView, count = 1, start, end, hover, onPick, onHover }: {
  view: string; setView: (m: string) => void; count?: 1 | 2; start: string | null; end: string | null; hover: string | null;
  onPick: (d: string) => void; onHover: (d: string | null) => void;
}) {
  const [jump, setJump] = useState<null | "month" | "year">(null);
  const [jy, setJy] = useState(+view.slice(0, 4));
  const shown = count === 2 ? [shiftMonth(view, -1), view] : [view];
  const nowY = +today().slice(0, 4), nowM = today().slice(0, 7);
  const firstY = Math.floor(jy / 12) * 12;
  const open = (mode: "month" | "year", y: number) => { setJy(y); setJump(jump === mode ? null : mode); };
  // When two months are shown, the jump picks the right-hand month; the left one is the month before.
  const pickMonth = (mi: number) => { setView(`${jy}-${pad(mi + 1)}`); setJump(null); };
  const step = (k: number) => (jump === "year" ? setJy(jy + 12 * k) : jump === "month" ? setJy(jy + k) : setView(shiftMonth(view, k)));
  return (
    <div className="cal">
      <div className="drp-nav">
        <button type="button" aria-label={jump === "year" ? "Earlier years" : jump === "month" ? "Previous year" : "Previous month"} onClick={() => step(-1)}><Icon n="left" /></button>
        <div className="drp-titles">
          {jump ? <div className="cal-title"><button type="button" className="cal-jump on" onClick={() => setJump(jump === "year" ? "month" : "year")} aria-label="Choose year">
              {jump === "year" ? `${firstY} – ${firstY + 11}` : jy}<Icon n="down" className="chev" /></button></div>
            : shown.map((m) => (
              <div className="cal-title" key={m}>
                <button type="button" className="cal-jump" aria-label={`Choose month, now ${monthTitle(m)}`} onClick={() => open("month", +m.slice(0, 4))}>{monthTitle(m)}</button>
                <button type="button" className="cal-jump" aria-label={`Choose year, now ${m.slice(0, 4)}`} onClick={() => open("year", +m.slice(0, 4))}>{m.slice(0, 4)}<Icon n="down" className="chev" /></button>
              </div>))}
        </div>
        <button type="button" aria-label={jump === "year" ? "Later years" : jump === "month" ? "Next year" : "Next month"} className="flip" onClick={() => step(1)}><Icon n="left" /></button>
      </div>
      {jump === "month" && <div className="cal-pick" role="grid" aria-label={`Months of ${jy}`}>
        {MONTHS.map((l, i) => { const m = `${jy}-${pad(i + 1)}`; return (
          <button type="button" key={l} role="gridcell" className={`${shown.includes(m) ? "on" : ""} ${m === nowM ? "now" : ""}`} onClick={() => pickMonth(i)}>{l}</button>); })}
      </div>}
      {jump === "year" && <div className="cal-pick" role="grid" aria-label="Years">
        {Array.from({ length: 12 }, (_, i) => firstY + i).map((y) => (
          <button type="button" key={y} role="gridcell" className={`${y === +view.slice(0, 4) ? "on" : ""} ${y === nowY ? "now" : ""}`} onClick={() => { setJy(y); setJump("month"); }}>{y}</button>))}
      </div>}
      {!jump && <div className="drp-months">{shown.map((m) => <MonthGrid key={m} m={m} start={start} end={end} hover={hover} onPick={onPick} onHover={onHover} />)}</div>}
      {!jump && view !== nowM && <button type="button" className="cal-today" onClick={() => setView(nowM)}>Back to this month</button>}
    </div>
  );
}
