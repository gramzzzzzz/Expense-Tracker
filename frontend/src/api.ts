const H = { "Content-Type": "application/json", "X-Requested-With": "expense-tracker" };
export async function authStatus(): Promise<{ setup: boolean; authenticated: boolean } | null> {
  try {
    const r = await fetch("/api/auth/status", { credentials: "same-origin" });
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
    return await r.json();
  } catch {
    return null; // offline or server down
  }
}
async function post(path: string, body: unknown) {
  const r = await fetch(path, { method: "POST", headers: H, credentials: "same-origin", body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.detail?.toString?.() ?? `HTTP ${r.status}`);
}
export const setupPassword = (password: string) => post("/api/auth/setup", { password });
export const login = (password: string) => post("/api/auth/login", { password });
export const logout = () => post("/api/auth/logout", {});
