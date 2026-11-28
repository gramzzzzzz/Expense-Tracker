// Backup file of unsynced changes (design doc 6.7). The readable sheet lists unsynced entries in the export
// layout; the hidden "_changes" sheet holds the exact queued changes (with their clocks) so a restore is lossless
// and idempotent (same op ids).
import { db, setMeta, type Op, type Rec } from "./data/db";
import { applyRemote, onLocalChange, type RemoteChange } from "./data/repo";
import { refreshPending, syncNow } from "./sync/engine";

type Handle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: string }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: string }) => Promise<PermissionState>;
};
// The file handle lives in its own tiny IndexedDB database, outside the synced/observed ledger database:
// handles are not plain data, and keeping them apart avoids change observers touching them.
function handleDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const q = indexedDB.open("ledger-handles", 1);
    q.onupgradeneeded = () => q.result.createObjectStore("h");
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
let memHandle: Handle | null = null; // used when the browser can't store the handle (it then lasts until reload)
async function getHandle(): Promise<Handle | null> {
  if (memHandle) return memHandle;
  const d = await handleDb();
  return new Promise((res) => {
    const r = d.transaction("h").objectStore("h").get("backup");
    r.onsuccess = () => res((r.result as Handle) ?? null);
    r.onerror = () => res(null);
  });
}
async function putHandle(h: Handle | null) {
  memHandle = null;
  const d = await handleDb();
  try {
    await new Promise<void>((res, rej) => {
      const t = d.transaction("h", "readwrite");
      if (h) t.objectStore("h").put(h, "backup"); else t.objectStore("h").delete("backup");
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  } catch {
    memHandle = h;
    await setMeta("backupProblem", "This browser can't remember the file after a restart. Choose the location again after reopening the app.");
  }
}

export const canPickLocation = () => typeof window !== "undefined" && "showSaveFilePicker" in window;
const HEAD = ["Date", "Type (incoming/outgoing)", "To (Outgoing, Transfer) /From (Incoming)", "Means(through)", "Account", "Amount",
  "Breakdown", "Comments", "Currency", "Original amount", "Entry ID", "Saved at", "Change"];

export async function buildWorkbook(): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Unsynced entries");
  ws.addRow(HEAD).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const ops = await db.outbox.orderBy("n").toArray();
  const accounts = new Map((await db.account.toArray()).map((a) => [a.id, a.name]));
  const seen = new Set<string>();
  for (const o of ops) {
    if (o.entity !== "entry" || seen.has(o.id)) continue;
    seen.add(o.id);
    const e = (await db.entry.get(o.id)) as Rec | undefined;
    if (!e) continue;
    const kind = e.deletedAt ? "deleted" : Object.keys(o.fields).includes("createdAt") ? "new" : "edited";
    const r = ws.addRow([e.date ? new Date(`${e.date}T00:00:00Z`) : null, e.type, e.party, e.means, accounts.get(e.accountId as string) ?? e.accountId,
      typeof e.amountPaise === "number" ? e.amountPaise / 100 : null,
      ((e.breakdown as { text: string; amountPaise?: number }[]) ?? []).map((b) => (b.amountPaise != null ? `${b.amountPaise / 100} - ${b.text}` : b.text)).join("\n"),
      e.comments ?? "", e.currency ?? "INR", e.amountMinor ?? null, o.id, new Date(o.createdAt), kind]);
    r.getCell(1).numFmt = "dd/mm/yyyy";
    r.getCell(6).numFmt = "[$₹]#,##0.00";
    r.getCell(7).alignment = { wrapText: true };
  }
  [12, 16, 26, 22, 8, 14, 40, 30, 8, 12, 38, 18, 8].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const raw = wb.addWorksheet("_changes", { state: "veryHidden" });
  raw.addRow(["opId", "entity", "id", "fields", "createdAt"]);
  for (const o of ops) raw.addRow([o.opId, o.entity, o.id, JSON.stringify(o.fields), o.createdAt]);
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function chooseLocation(): Promise<string | null> {
  const h = (await (window as any).showSaveFilePicker({
    suggestedName: "ledger-unsynced.xlsx",
    types: [{ description: "Excel workbook", accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } }],
  })) as Handle;
  await putHandle(h);
  await setMeta("backupName", h.name);
  await writeNow(true);
  return h.name;
}
export async function turnOff() {
  await putHandle(null);
  await setMeta("backupName", null);
  await setMeta("backupProblem", null);
}

let writing: Promise<void> | null = null;
/** Rewrite the chosen file. `interactive` = called from a click, so a permission prompt may be shown. */
export async function writeNow(interactive = false): Promise<void> {
  const h = await getHandle();
  if (!h) return;
  if (writing) return writing;
  writing = (async () => {
    try {
      let perm = (await h.queryPermission?.({ mode: "readwrite" })) ?? "granted";
      if (perm !== "granted" && interactive) perm = (await h.requestPermission?.({ mode: "readwrite" })) ?? "denied";
      if (perm !== "granted") throw new Error("The browser needs permission again. Open Settings → Backup file and tap Write now.");
      const blob = await buildWorkbook();
      const w = await h.createWritable(); // writes to a temporary file; replaced on close
      await w.write(await blob.arrayBuffer());
      await w.close();
      await setMeta("backupWrittenAt", Date.now());
      await setMeta("backupCount", await db.outbox.count());
      if (!memHandle) await setMeta("backupProblem", null);
    } catch (e) {
      await setMeta("backupProblem", String((e as Error).message ?? e));
    } finally {
      writing = null;
    }
  })();
  return writing;
}

/** Where the browser can't write to a folder (iPhone Safari, Firefox): share or download a copy. */
export async function saveCopy() {
  const blob = await buildWorkbook();
  const name = `ledger-unsynced-${new Date().toISOString().slice(0, 10)}.xlsx`;
  const file = new File([blob], name, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    await nav.share({ files: [file], title: "Ledger backup" }).catch(() => {});
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  await setMeta("backupWrittenAt", Date.now());
}

let t: ReturnType<typeof setTimeout> | null = null;
export function startBackupWriter() {
  const schedule = () => {
    if (t) clearTimeout(t);
    t = setTimeout(() => void writeNow(false), 2000);
  };
  onLocalChange(schedule);
  return schedule; // also called after each sync
}

// ---------- restore ----------
export interface RestoreRow { op: Op; status: "new" | "present" | "newer-here" | "deleted-here"; label: string }

export async function readBackup(file: File): Promise<RestoreRow[]> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const raw = wb.getWorksheet("_changes");
  if (!raw) throw new Error("This is not a Ledger backup file (no _changes sheet).");
  const rows: RestoreRow[] = [];
  const queued = new Set((await db.outbox.toArray()).map((o) => o.opId));
  raw.eachRow((r, i) => {
    if (i === 1) return;
    const [opId, entity, id, fields, createdAt] = (r.values as unknown[]).slice(1) as [string, string, string, string, number];
    rows.push({ op: { opId, entity, id, fields: JSON.parse(fields), createdAt: Number(createdAt) || Date.now() }, status: "new", label: "" });
  });
  for (const row of rows) {
    const { op } = row;
    const cur = (await db.table(op.entity).get(op.id).catch(() => undefined)) as Rec | undefined;
    const f = op.fields;
    row.label = `${op.entity === "entry" ? (f.party?.[0] as string) || (f.type?.[0] as string) || "Entry" : op.entity}${f.amountPaise ? ` · ₹${(f.amountPaise[0] as number) / 100}` : ""}${f.date ? ` · ${f.date[0]}` : ""}`;
    if (queued.has(op.opId)) row.status = "present";
    else if (!cur) row.status = "new";
    else if (cur.deletedAt && !("deletedAt" in f)) row.status = "deleted-here";
    else {
      const names = Object.keys(f);
      const allOlderOrSame = names.every((k) => (cur._c?.[k] ?? "") >= f[k][1]);
      const someNewerDiffers = names.some((k) => (cur._c?.[k] ?? "") > f[k][1] && JSON.stringify(cur[k]) !== JSON.stringify(f[k][0]));
      row.status = someNewerDiffers ? "newer-here" : allOlderOrSame ? "present" : "new";
    }
  }
  return rows;
}

/** Apply restored changes with their original clocks and op ids: the normal merge decides per field, and the
 * server ignores op ids it has already applied, so restoring twice changes nothing. */
export async function applyRestore(rows: RestoreRow[]): Promise<number> {
  const take = rows.filter((r) => r.status === "new" || r.status === "deleted-here");
  const changes: RemoteChange[] = take.map(({ op }) => ({
    entity: op.entity, id: op.id, seq: 0,
    data: Object.fromEntries(Object.entries(op.fields).map(([k, [v]]) => [k, v])),
    clocks: Object.fromEntries(Object.entries(op.fields).map(([k, [, c]]) => [k, [c, 0, "restore"]])) as RemoteChange["clocks"],
  }));
  await applyRemote(changes);
  await db.transaction("rw", db.outbox, async () => {
    for (const { op } of take) await db.outbox.add({ ...op, n: undefined, createdAt: Date.now() });
  });
  await refreshPending();
  void syncNow();
  return take.length;
}
