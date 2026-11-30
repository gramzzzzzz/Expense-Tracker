import { useEffect, useMemo, useRef, useState } from "react";
import { useAllEntries } from "../data/hooks";
import { COMMON, symbol } from "../logic/currency";
import { norm } from "../logic/autocomplete";
import { Icon } from "./Icon";

/** Every ISO currency the browser knows, with its English name. */
function allCurrencies(): { code: string; name: string }[] {
  let codes: string[] = COMMON;
  try { codes = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("currency"); } catch { /* old browser */ }
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames(["en"], { type: "currency" }); } catch { /* old browser */ }
  return codes.map((code) => ({ code, name: names?.of(code) ?? code }));
}
const LIST = allCurrencies();

/** Searchable currency picker: type a code, name or country word ("dollar", "yen", "thai"). Recently used first. */
export function CurrencyPicker({ value, onChange, label = "Currency", allowNone, noneLabel = "As usual", compact = false }: {
  value: string; onChange: (c: string) => void; label?: string; allowNone?: boolean; noneLabel?: string; compact?: boolean;
}) {
  const entries = useAllEntries();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const recent = useMemo(() => {
    const seen = new Map<string, string>();
    [...entries].sort((a, b) => (a.date < b.date ? 1 : -1)).forEach((e) => e.currency && e.currency !== "INR" && !seen.has(e.currency) && seen.set(e.currency, e.date));
    return [...seen.keys()].slice(0, 5);
  }, [entries]);
  const results = useMemo(() => {
    const nq = norm(q);
    const byCode = new Map(LIST.map((c) => [c.code, c]));
    const ordered = [...new Set(["INR", ...recent, ...COMMON, ...LIST.map((c) => c.code)])].map((c) => byCode.get(c) ?? { code: c, name: c });
    const hits = nq ? ordered.filter((c) => c.code.toLowerCase().startsWith(nq) || norm(c.name).split(" ").some((w) => w.startsWith(nq)) || norm(c.name).includes(nq)) : ordered;
    const list: { code: string; name: string }[] = allowNone && !nq ? [{ code: "", name: noneLabel }, ...hits] : hits;
    return list.slice(0, 60);
  }, [q, recent, allowNone, noneLabel]);
  useEffect(() => {
    if (!open) return;
    setQ(""); setActive(0);
    setTimeout(() => input.current?.focus(), 0);
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  useEffect(() => { wrap.current?.querySelector(".sel-opt.on")?.scrollIntoView({ block: "nearest" }); }, [active]);
  const pick = (c: string) => { onChange(c); setOpen(false); };
  const shown = value ? `${value}` : noneLabel;
  return (
    <div className={`sel cur-pick ${compact ? "compact" : ""}`} ref={wrap}>
      <button type="button" className={compact ? "curbtn" : "sel-btn"} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label} ${shown}`} onClick={() => setOpen(!open)}>
        <span>{value ? `${symbol(value)} ${value}` : noneLabel}</span><Icon n="down" className="chev" />
      </button>
      {open && (
        <div className="sel-list cur-list" role="dialog" aria-label={`Choose ${label.toLowerCase()}`}>
          <div className="cur-search"><Icon n="search" />
            <input ref={input} aria-label="Search currencies" placeholder="Search: dollar, euro, THB…" value={q}
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                else if (e.key === "Enter" && results[active]) { e.preventDefault(); pick(results[active].code); }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
              }} /></div>
          <div role="listbox" aria-label={label} className="cur-items">
            {!q && recent.length > 0 && <div className="sel-group">Recently used</div>}
            {results.map((c, i) => (
              <div key={c.code || "none"} role="option" aria-selected={c.code === value} className={`sel-opt ${i === active ? "on" : ""} ${c.code === value ? "cur" : ""}`}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(c.code); }}>
                <span className="cur-row">{c.code ? <><b className="cur-code">{c.code}</b><span className="cur-sym">{symbol(c.code)}</span><span className="muted ell">{c.name}</span></> : <span>{c.name}</span>}</span>
                {c.code === value && <Icon n="check" />}
              </div>))}
            {!results.length && <div className="sel-opt muted">No currency matches “{q}”</div>}
          </div>
        </div>)}
    </div>
  );
}
