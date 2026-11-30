import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDesktop } from "../data/useDesktop";
import { isoDate, today } from "../logic/dates";
import { Calendar } from "./Calendar";
import { Icon } from "./Icon";

export const dateLabel = (d: string) => new Date(d + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** In-app single-date picker: a button showing the date, opening a calendar with quick choices. */
export function DatePicker({ value, onChange, label, noneLabel = "No date", allowNone = true, quick = true, pill }: {
  value: string; onChange: (d: string) => void; label: string; noneLabel?: string; allowNone?: boolean; quick?: boolean;
  /** Render the trigger as a chip (entry form) instead of a field-style button; the text to show, and whether it is selected. */
  pill?: { text: string; on: boolean };
}) {
  const desktop = useDesktop();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState((value || today()).slice(0, 7));
  const wrap = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  // Desktop: float the calendar next to the button, in a portal, so scrolling rows and panels can't clip it.
  useLayoutEffect(() => {
    if (!open || !desktop) { setPos(null); return; }
    const place = () => {
      const r = wrap.current!.getBoundingClientRect(), W = 300, H = pop.current?.offsetHeight ?? 360;
      const below = window.innerHeight - r.bottom - 8 >= H;
      setPos({ top: below ? r.bottom + 6 : Math.max(8, r.top - H - 6), left: Math.min(Math.max(8, r.left), window.innerWidth - W - 8) });
    };
    place();
    const id = requestAnimationFrame(place);
    addEventListener("resize", place); addEventListener("scroll", place, true);
    return () => { cancelAnimationFrame(id); removeEventListener("resize", place); removeEventListener("scroll", place, true); };
  }, [open, desktop]);
  useEffect(() => {
    if (!open) return;
    setView((value || today()).slice(0, 7));
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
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
      {pill ? <button type="button" className={`pill dp-pill ${pill.on ? "on" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value ? dateLabel(value) : noneLabel}`} onClick={() => setOpen(!open)}>
        {pill.text}<Icon n="down" className="tiny" /></button> :
      <button type="button" className="sel-btn dp-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value ? dateLabel(value) : noneLabel}`} onClick={() => setOpen(!open)}>
        <span className={value ? "" : "muted"}><Icon n="cal" />{value ? dateLabel(value) : noneLabel}</span><Icon n="down" className="chev" />
      </button>}
      {open && <>
        {!desktop && createPortal(<div className="scrim dim" style={{ zIndex: 199 }} onMouseDown={(e) => e.stopPropagation()} onClick={() => setOpen(false)} />, document.body)}
        {createPortal(<div ref={pop} className={`dp-pop ${desktop ? "float" : ""}`} role="dialog" aria-label={`Choose ${label.toLowerCase()}`}
          style={desktop ? { top: pos?.top ?? -9999, left: pos?.left ?? -9999 } : undefined}>
          {(quick || (allowNone && value)) && <div className="dp-quick">
            {allowNone && <button type="button" className={!value ? "on" : ""} onClick={() => pick("")}>{quick ? noneLabel : "Clear"}</button>}
            {quick && quicks.map(([l, d]) => <button type="button" key={l} className={value === d ? "on" : ""} onClick={() => pick(d)}>{l}</button>)}
          </div>}
          <Calendar view={view} setView={setView} start={value || null} end={value || null} hover={null} onPick={pick} onHover={() => {}} />
        </div>, document.body)}
      </>}
    </div>
  );
}
