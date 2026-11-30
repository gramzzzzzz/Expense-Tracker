import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface Option<T extends string | number> { value: T; label: React.ReactNode; text?: string }

/** App-styled dropdown (WAI-ARIA listbox button). Replaces the browser's <select>. */
export function Select<T extends string | number>({ value, options, onChange, label, placeholder = "Choose…", compact = false }: {
  value: T | null; options: Option<T>[]; onChange: (v: T) => void; label: string; placeholder?: string; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();
  const cur = options.find((o) => o.value === value);
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) wrap.current?.querySelector(`#${CSS.escape(id)}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, open, id]);
  const pick = (o: Option<T>) => { onChange(o.value); setOpen(false); };
  return (
    <div className={`sel ${compact ? "compact" : ""}`} ref={wrap}>
      <button type="button" className="sel-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${cur?.text ?? (typeof cur?.label === "string" ? cur.label : placeholder)}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setOpen(true); return; }
          if (!open) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(options[active]); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          else if (e.key === "Tab") setOpen(false);
        }}>
        <span className={cur ? "" : "muted"}>{cur?.label ?? placeholder}</span><Icon n="down" className="chev" />
      </button>
      {open && (
        <div className="sel-list" role="listbox" aria-label={label} aria-activedescendant={`${id}-${active}`}>
          {options.map((o, i) => (
            <div key={String(o.value)} id={`${id}-${i}`} role="option" aria-selected={o.value === value}
              className={`sel-opt ${i === active ? "on" : ""} ${o.value === value ? "cur" : ""}`}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>
              <span>{o.label}</span>{o.value === value && <Icon n="check" />}
            </div>))}
        </div>)}
    </div>
  );
}

/** App-styled checkbox (a real input, so it stays accessible). */
export function Check({ checked, onChange, label, children }: { checked: boolean; onChange: (v: boolean) => void; label?: string; children?: React.ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="box" aria-hidden="true"><Icon n="check" /></span>
      {children && <span className="check-text">{children}</span>}
    </label>
  );
}
