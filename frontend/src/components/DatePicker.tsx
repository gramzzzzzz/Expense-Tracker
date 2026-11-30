import { useEffect, useRef, useState } from "react";
import { useDesktop } from "../data/useDesktop";
import { isoDate, shiftMonth, today } from "../logic/dates";
import { MonthGrid } from "./DateRangePicker";
import { Icon } from "./Icon";

export const dateLabel = (d: string) => new Date(d + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** In-app single-date picker: a button showing the date, opening a calendar with quick choices. */
export function DatePicker({ value, onChange, label, noneLabel = "No date", allowNone = true, quick = true }: {
  value: string; onChange: (d: string) => void; label: string; noneLabel?: string; allowNone?: boolean; quick?: boolean;
}) {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState((value || today()).slice(0, 7));
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setView((value || today()).slice(0, 7));
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (d: string) => { onChange(d); setOpen(false); };
  const plus = (n: number) => isoDate(new Date(Date.now() + n * 864e5));
  const eom = () => { const d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
  const quicks: [string, string][] = [["Today", today()], ["In a week", plus(7)], ["In 2 weeks", plus(14)], ["End of month", eom()]];
  return (
    <div className="dp" ref={wrap}>
      <button type="button" className="sel-btn dp-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value ? dateLabel(value) : noneLabel}`} onClick={() => setOpen(!open)}>
        <span className={value ? "" : "muted"}><Icon n="cal" />{value ? dateLabel(value) : noneLabel}</span><Icon n="down" className="chev" />
      </button>
      {open && <>
        {!desktop && <div className="scrim dim" style={{ zIndex: 59 }} onClick={() => setOpen(false)} />}
        <div className="dp-pop" role="dialog" aria-label={`Choose ${label.toLowerCase()}`}>
          {quick && <div className="dp-quick">
            {allowNone && <button type="button" className={!value ? "on" : ""} onClick={() => pick("")}>{noneLabel}</button>}
            {quicks.map(([l, d]) => <button type="button" key={l} className={value === d ? "on" : ""} onClick={() => pick(d)}>{l}</button>)}
          </div>}
          <div className="drp-nav">
            <button type="button" aria-label="Previous month" onClick={() => setView(shiftMonth(view, -1))}><Icon n="left" /></button>
            <div className="drp-titles"><b>{new Date(+view.slice(0, 4), +view.slice(5, 7) - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</b></div>
            <button type="button" aria-label="Next month" className="flip" onClick={() => setView(shiftMonth(view, 1))}><Icon n="left" /></button>
          </div>
          <MonthGrid m={view} start={value || null} end={value || null} hover={null} onPick={pick} onHover={() => {}} />
        </div>
      </>}
    </div>
  );
}
