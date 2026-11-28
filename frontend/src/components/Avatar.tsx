import { norm } from "../logic/autocomplete";
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export function Avatar({ name }: { name: string }) {
  const n = norm(name);
  const ini = n.split(" ").filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
  return <div className="av" style={{ ["--h" as string]: hue(n) }}>{ini}</div>;
}
