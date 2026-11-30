import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { inr, inrShort } from "../logic/money";

/**
 * A rounded amount (₹16.6k) that reveals the exact amount (₹16,598.50).
 * Desktop: shows while hovering. Touch: a tap shows a small tooltip that fades after ~2 s.
 */
/** `short={false}` shows the exact amount (no tooltip needed). */
export function Amt({ v, prefix = "", className = "num", short: useShort = true }: { v: number; prefix?: string; className?: string; short?: boolean }) {
  const short = useShort ? inrShort(v) : inr(v), full = inr(v);
  const ref = useRef<HTMLSpanElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; hover: boolean; k: number } | null>(null);
  const timer = useRef<number>(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (short === full) return <span className={className}>{prefix}{short}</span>;
  const place = (hover: boolean) => {
    const r = ref.current!.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, 70), window.innerWidth - 70);
    setTip({ x, y: r.top - 6, hover, k: Date.now() });
  };
  return (
    <span ref={ref} className={`${className} amtx`} aria-label={`${prefix}${full}`}
      onPointerEnter={(e) => e.pointerType === "mouse" && place(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setTip(null)}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return;
        place(false); clearTimeout(timer.current); timer.current = window.setTimeout(() => setTip(null), 1800);
      }}>
      {prefix}{short}
      {tip && createPortal(<span key={tip.k} role="tooltip" className={`amt-tip ${tip.hover ? "hover" : ""}`} style={{ left: tip.x, top: tip.y }}>{prefix}{full}</span>, document.body)}
    </span>
  );
}
