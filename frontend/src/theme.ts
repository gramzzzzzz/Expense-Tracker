export type Theme = "system" | "light" | "dark";
const mq = () => matchMedia("(prefers-color-scheme: dark)");
export const getTheme = (): Theme => (localStorage.getItem("theme") as Theme) || "system";
export function applyTheme(t: Theme = getTheme()) {
  const dark = t === "dark" || (t === "system" && mq().matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#121211" : "#f6f6f3");
}
export function setTheme(t: Theme) {
  localStorage.setItem("theme", t);
  applyTheme(t);
}
export function watchSystemTheme() {
  mq().addEventListener("change", () => applyTheme());
}
