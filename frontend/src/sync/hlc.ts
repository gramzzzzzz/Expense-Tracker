// Hybrid logical clock, same format as backend/app/services/hlc.py:
// "<ms:15>-<counter:5>-<device>" so string order == clock order.
let lastMs = 0;
let counter = 0;
let offsetMs = 0; // serverTime - local time, measured on each sync

const pad = (n: number, w: number) => String(n).padStart(w, "0");
export const fmt = (ms: number, c: number, device: string) => `${pad(ms, 15)}-${pad(c, 5)}-${device}`;

export function parse(stamp: string): [number, number, string] {
  const m = /^(\d{15})-(\d{5})-([A-Za-z0-9_-]{1,64})$/.exec(stamp);
  if (!m) throw new Error(`invalid clock ${stamp}`);
  return [Number(m[1]), Number(m[2]), m[3]];
}

export function setOffset(ms: number) {
  offsetMs = ms;
}

/** Next stamp for a local change: monotonic even if the wall clock goes backwards. */
export function now(device: string, wall = Date.now()): string {
  const ms = Math.max(wall + offsetMs, lastMs);
  counter = ms === lastMs ? counter + 1 : 0;
  lastMs = ms;
  return fmt(ms, counter, device);
}

/** Merge a remote stamp so later local stamps sort after everything already seen. */
export function receive(stamp: string, wall = Date.now()) {
  const [ms, c] = parse(stamp);
  const local = wall + offsetMs;
  if (ms > lastMs && ms >= local) {
    lastMs = ms;
    counter = c;
  } else if (ms === lastMs) {
    counter = Math.max(counter, c);
  }
}

export function _reset() {
  lastMs = 0;
  counter = 0;
  offsetMs = 0;
}
