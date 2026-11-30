// End-to-end: offline entry, closing and reopening offline, automatic sync when back online,
// two devices converging, conflict reported. Run against a server on BASE with a fresh data dir.
//   node e2e/offline.e2e.cjs   (PLAYWRIGHT=path/to/playwright, BASE=http://127.0.0.1:8001, SHOTS=dir)
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8001";
const SHOTS = process.env.SHOTS || "";
const PW = "correct horse battery";

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };

async function addEntry(page, { amount, party, type }) {
  await page.getByRole("button", { name: /Add entry|New entry/ }).first().click();
  if (type) await page.getByRole("radio", { name: type }).click();
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  if (party) await page.locator("#party").fill(party);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("dialog", { name: "New entry" }).waitFor({ state: "detached" });
}
const pill = (page) => page.locator("button.sync");
async function waitSynced(page, ms = 15000) {
  await page.waitForFunction(() => (document.querySelector("button.sync")?.textContent || "").includes("Synced"), null, { timeout: ms });
}
async function serverEntries(request) {
  const r = await request.post(`${BASE}/api/sync`, { headers: { "X-Requested-With": "expense-tracker" },
    data: { deviceId: "probe" + Date.now(), cursor: 0, ops: [], schema: 1 } });
  const j = await r.json();
  return j.changes.filter((c) => c.entity === "entry" && !c.data.deletedAt).map((c) => c.data);
}

(async () => {
  const browser = await chromium.launch();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await phone.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // ---- first visit online: set up ----
  await page.goto(BASE);
  await page.getByLabel("Password", { exact: true }).fill(PW);
  await page.getByLabel("Repeat password").fill(PW);
  await page.getByRole("button", { name: "Create and continue" }).click();
  await page.locator(".mtitle").waitFor();
  await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready.then(() => true), null, { timeout: 15000 });
  await page.reload(); // make sure the page is controlled by the service worker
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await waitSynced(page);
  check(true, "setup, default lists synced, service worker controls the page");
  // no starting accounts: add two in Settings
  await page.goto(BASE + "/#/settings");
  await page.getByRole("button", { name: /^Accounts/ }).first().click();
  for (const n of ["Alpha Bank", "Beta Bank"]) {
    await page.locator(".set-sec", { hasText: "Accounts" }).getByRole("button", { name: "Add" }).click();
    await page.locator("#iname").fill(n);
    await page.getByRole("button", { name: "Add account" }).click();
    await page.locator(".set-row", { hasText: n }).waitFor();
  }
  await page.goto(BASE + "/#/month/" + new Date().toISOString().slice(0, 7));
  check(true, "accounts added in Settings");

  await addEntry(page, { amount: "1250.50", party: "Corner Fuels" });
  await waitSynced(page);
  check((await serverEntries(page.request)).length === 1, "online entry reached the server");

  // ---- go offline, add 3 entries ----
  await phone.setOffline(true);
  await addEntry(page, { amount: "300", party: "Arjun" });
  await addEntry(page, { amount: "600", party: "Rail Co" });
  await addEntry(page, { amount: "5000", type: "Transfer" });
  await page.waitForTimeout(2500);
  const label = await pill(page).getAttribute("aria-label");
  check(/offline|reach/i.test(label) && /3 waiting/.test(label), `pill shows offline with 3 waiting (“${label}”)`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e2e-offline-month.png` });

  // ---- close the tab while offline, reopen while still offline ----
  await page.close();
  const page2 = await phone.newPage();
  page2.on("pageerror", (e) => errors.push(e.message));
  await page2.goto(BASE + "/");
  await page2.locator(".mtitle").waitFor({ timeout: 10000 });
  const rows = await page2.locator(".tx").count();
  const pendingDots = await page2.locator(".tx .pend").count();
  check(rows === 4, `reopened offline: app loads and shows all 4 entries (${rows})`);
  check(pendingDots === 3, `the 3 offline entries are marked unsynced (${pendingDots})`);
  check((await serverEntries(page2.request)).length === 1, "server still has only the online entry");
  await pill(page2).click();
  if (SHOTS) await page2.screenshot({ path: `${SHOTS}/e2e-offline-syncpanel.png` });
  await page2.keyboard.press("Escape");

  // ---- back online: syncs by itself ----
  await phone.setOffline(false);
  await waitSynced(page2, 20000);
  const onServer = await serverEntries(page2.request);
  check(onServer.length === 4, `back online: all 4 entries synced without pressing anything (${onServer.length})`);
  const xfer = onServer.find((e) => e.type === "Internal Transfer");
  check(xfer && !xfer.categoryId && xfer.toAccountId && xfer.toAccountId !== xfer.accountId, "transfer stored with from/to accounts and no category");
  check((await page2.locator(".tx .pend").count()) === 0, "no unsynced markers left");

  // ---- second device sees everything; same-field edits conflict ----
  const laptop = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const lp = await laptop.newPage();
  lp.on("pageerror", (e) => errors.push(e.message));
  await lp.goto(BASE);
  await lp.getByLabel("Password", { exact: true }).fill(PW);
  await lp.getByRole("button", { name: "Sign in" }).click();
  await lp.locator(".mtitle").waitFor();
  await lp.waitForFunction(() => document.querySelectorAll(".tx, table.grid tbody tr:not(.dayrow)").length === 4, null, { timeout: 15000 });
  check(true, "laptop signed in and pulled all 4 entries");
  if (SHOTS) await lp.screenshot({ path: `${SHOTS}/e2e-laptop-dark.png` });

  await phone.setOffline(true);
  await page2.locator(".tx", { hasText: "Arjun" }).click();
  await page2.locator("#comments").fill("phone edit");
  await page2.getByRole("button", { name: "Save changes" }).click();
  await page2.waitForTimeout(300);
  await lp.locator("table.grid tbody tr", { hasText: "Arjun" }).click();
  await lp.getByRole("button", { name: "Edit", exact: true }).click();
  await lp.locator("#comments").fill("laptop edit");
  await lp.getByRole("button", { name: "Save changes" }).click();
  await waitSynced(lp);
  await phone.setOffline(false);
  let conflicts = [];
  for (let i = 0; i < 40 && !conflicts.length; i++) {
    await page2.waitForTimeout(500);
    conflicts = await (await page2.request.get(`${BASE}/api/conflicts`)).json();
  }
  console.log("      conflicts:", JSON.stringify(conflicts.map((c) => [c.field, c.keptValue, c.replacedValue])));
  check(conflicts.length === 1 && conflicts[0].replacedValue === "phone edit", "same field edited on both: later edit kept, other logged for review");
  await lp.reload();
  await lp.locator("table.grid tbody tr", { hasText: "Arjun" }).click();
  await lp.getByRole("button", { name: "Edit", exact: true }).click();
  check((await lp.locator("#comments").inputValue()) === "laptop edit", "both devices converge on the later edit");
  await lp.keyboard.press("Escape");

  // ---- month picker ----
  await page2.reload();
  await page2.locator(".tx").first().waitFor();
  await page2.locator(".mtitle").click();
  await page2.locator(".mcell.on .mo").waitFor({ timeout: 5000 }).catch(() => {});
  if (SHOTS) await page2.screenshot({ path: `${SHOTS}/e2e-picker.png` });
  const cell = await page2.locator(".mcell.on").innerText();
  check(/↑/.test(cell), `picker shows spent for the current month (“${cell.replace(/\n/g, " ")}”)`);

  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
