import { useState } from "react";
import { login, setupPassword } from "../api";

export function AuthPage({ mode, onDone }: { mode: "setup" | "login"; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (mode === "setup" && pw.length < 8) return setErr("Use at least 8 characters.");
    if (mode === "setup" && pw !== pw2) return setErr("The passwords don't match.");
    setBusy(true);
    try {
      await (mode === "setup" ? setupPassword(pw) : login(pw));
      onDone();
    } catch (x) {
      setErr(String((x as Error).message));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="auth" onSubmit={go}>
      <div className="brand"><i style={{ width: 28, height: 28, borderRadius: 9, background: "var(--accent)", display: "inline-block" }} /></div>
      <h1>{mode === "setup" ? "Set a password" : "Sign in"}</h1>
      <p className="muted">{mode === "setup" ? "This protects your ledger. You'll use it on each device once." : "Your data on this device stays here while you sign in."}</p>
      <div className="field"><label htmlFor="pw">Password</label>
        <input id="pw" type="password" autoComplete={mode === "setup" ? "new-password" : "current-password"} autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></div>
      {mode === "setup" && <div className="field"><label htmlFor="pw2">Repeat password</label>
        <input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></div>}
      {err && <div className="err" role="alert">{err}</div>}
      <button className="save" disabled={busy}>{mode === "setup" ? "Create and continue" : "Sign in"}</button>
    </form>
  );
}
