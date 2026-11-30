import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Sheet } from "./Sheet";

/** In-app replacement for window.prompt / window.confirm. Usage: `const name = await ask({ ... })`. */
interface Req { title: string; body?: string; input?: string | null; placeholder?: string; ok?: string; danger?: boolean; resolve: (v: string | null) => void }
let current: Req | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function ask(o: Omit<Req, "resolve">): Promise<string | null> {
  return new Promise((resolve) => { current = { ...o, resolve }; emit(); });
}
export const confirmDialog = (title: string, body?: string, ok = "OK", danger = false) =>
  ask({ title, body, ok, danger, input: null }).then((v) => v !== null);

export function DialogHost() {
  const req = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current);
  return req ? <DialogBox req={req} /> : null;
}

function DialogBox({ req }: { req: Req }) {
  const [val, setVal] = useState(req.input ?? ""); // set on first render, no empty frame
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { inp.current?.select(); }, []);
  const done = (v: string | null) => { current = null; emit(); req.resolve(v); };
  return (
    <Sheet label={req.title} onClose={() => done(null)} className="dialog">
      <b className="dialog-title">{req.title}</b>
      {req.body && <p className="muted ssub" style={{ margin: "6px 0 0" }}>{req.body}</p>}
      {req.input !== null && req.input !== undefined && (
        <div className="field"><input ref={inp} autoFocus aria-label={req.title} value={val} placeholder={req.placeholder}
          onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && done(val)} /></div>)}
      <div className="row-actions">
        <button type="button" onClick={() => done(null)}>Cancel</button>
        <button type="button" className={req.danger ? "danger-solid" : "primary"} onClick={() => done(req.input === null ? "" : val)}>{req.ok ?? "OK"}</button>
      </div>
    </Sheet>
  );
}
