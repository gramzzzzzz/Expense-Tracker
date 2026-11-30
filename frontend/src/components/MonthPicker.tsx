import { useLiveQuery } from "dexie-react-hooks";
import { Amt } from "./Amt";
import { useMemo, useState } from "react";
import { db } from "../data/db";
import { live } from "../logic/totals";
import { monthShort, pad, thisMonth } from "../logic/dates";
import { inrShort } from "../logic/money";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";

/** Month and year picker (design doc 4.6): ↑ spent in red, ↓ received in green, each only when > 0. */
export function MonthPicker({ month, onPick, onClose }: { month: string; onPick: (m: string) => void; onClose: () => void }) {
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const entries = useLiveQuery(() => db.entry.toArray(), [], []);
  const stats = useMemo(() => {
    const m = new Map<string, { out: number; inc: number; n: number }>();
    for (const e of entries) {
      if (!live(e)) continue;
      const k = e.date.slice(0, 7);
      const s = m.get(k) ?? { out: 0, inc: 0, n: 0 };
      s.n++;
      if (e.type === "Outgoing") s.out += e.amountPaise;
      if (e.type === "Incoming") s.inc += e.amountPaise;
      m.set(k, s);
    }
    return m;
  }, [entries]);
  const years = new Set([...stats.keys()].map((k) => Number(k.slice(0, 4))));
  const cur = thisMonth();
  return (
    <Sheet label="Choose month" onClose={onClose} className="picker">
      <div className="phead">
        <button className="iconbtn" aria-label="Previous year" onClick={() => setYear(year - 1)}><Icon n="left" /></button>
        <b className="pyear">{year}</b>
        <button className="iconbtn" aria-label="Next year" onClick={() => setYear(year + 1)}><Icon n="right" /></button>
      </div>
      <div className="years">
        {Array.from({ length: 6 }, (_, i) => year - 3 + i).map((y) => (
          <button key={y} className={`ychip ${y === year ? "on" : ""} ${years.has(y) ? "" : "none"}`} onClick={() => setYear(y)}>{y}</button>
        ))}
      </div>
      <div className="mgrid">
        {Array.from({ length: 12 }, (_, i) => `${year}-${pad(i + 1)}`).map((m) => {
          const s = stats.get(m);
          return (
            <button key={m} className={`mcell ${m === month ? "on" : ""} ${m === cur ? "now" : ""} ${s ? "" : "none"}`}
              aria-current={m === month ? "date" : undefined} onClick={() => onPick(m)}>
              <span className="mname">{monthShort(m)}{m === cur && m !== month && <i className="now-dot" aria-label="this month" />}</span>
              {s && s.out > 0 && <small className="num mo" aria-label={`spent ${inrShort(s.out)}`}><Amt v={s.out} prefix="↑ " className="" /></small>}
              {s && s.inc > 0 && <small className="num mi" aria-label={`received ${inrShort(s.inc)}`}><Amt v={s.inc} prefix="↓ " className="" /></small>}
              {!s && <small>—</small>}
            </button>
          );
        })}
      </div>
      <div className="pfoot"><span className="muted"><span className="mo">↑ spent</span> · <span className="mi">↓ received</span> · <i className="now-dot" /> today's month</span>
        <button className="btn-s" onClick={() => onPick(cur)}>This month</button></div>
    </Sheet>
  );
}
