// Feature walk-through on made-up data loaded with the import script (fresh server data dir required).
//   PLAYWRIGHT=... BASE=http://127.0.0.1:8001 SHOTS=/tmp/shots node e2e/features.e2e.cjs  (uses a made-up sheet)
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const path = require("path");
const BASE = process.env.BASE || "http://127.0.0.1:8001";
const SHOTS = process.env.SHOTS || "";
const PW = "correct horse battery";
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const shot = async (p, n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` });
const _d = new Date(); const today = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, "0")}-${String(_d.getDate()).padStart(2, "0")}`; // local date, like the app
const H = { "X-Requested-With": "expense-tracker" };

// Headless browsers can't click through a save dialog: hand the app a file in the origin-private file system.
const fakePicker = () => {
  // A stand-in handle that writes into the origin-private file system. (Real OPFS handles can't be used:
  // Chrome for Testing crashes when one is stored in IndexedDB.) It can't be stored either, so the app keeps it
  // in memory, which is the fallback path being exercised here.
  window.showSaveFilePicker = async () => {
    const dir = await navigator.storage.getDirectory();
    const real = await dir.getFileHandle("ledger-unsynced.xlsx", { create: true });
    return { kind: "file", name: "ledger-unsynced.xlsx", queryPermission: async () => "granted", requestPermission: async () => "granted",
      createWritable: () => real.createWritable(), getFile: () => real.getFile() };
  };
};

async function serverEntries(req) {
  const j = await (await req.post(`${BASE}/api/sync`, { headers: H, data: { deviceId: "probe" + Date.now(), cursor: 0, ops: [], schema: 1 } })).json();
  return j.changes.filter((c) => c.entity === "entry" && !c.data.deletedAt).map((c) => ({ id: c.id, ...c.data }));
}
const waitSynced = (p, ms = 20000) => p.waitForFunction(() => (document.querySelector("button.sync")?.textContent || "").includes("Synced"), null, { timeout: ms });
async function openForm(p) {
  await p.getByRole("button", { name: /Add entry|New entry/ }).first().click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
}
async function saveForm(p) {
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor({ state: "detached" });
}

(async () => {
  const browser = await chromium.launch({ channel: "chromium" }); // the headless shell crashes on File System Access writes
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "light" });
  await ctx.addInitScript(fakePicker);
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept(d.defaultValue || ""));
  p.on("crash", () => console.log("PAGE CRASHED"));
  p.on("close", () => console.log("page closed"));
  p.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));

  // ---- set up, then load a made-up sheet with the one-time import script ----
  await p.goto(BASE);
  await p.getByLabel("Password", { exact: true }).fill(PW);
  await p.getByLabel("Repeat password").fill(PW);
  await p.getByRole("button", { name: "Create and continue" }).click();
  await p.locator(".mtitle").waitFor();
  await p.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  const { execFileSync } = require("child_process");
  const root = path.join(__dirname, "../..");
  const py = process.env.PYTHON || path.join(root, ".venv/bin/python");
  execFileSync(py, [path.join(root, "backend/tests/sample_sheet.py"), "/tmp/ledger-sample.xlsx"]);
  const outp = execFileSync(py, [path.join(root, "scripts/import_sheet.py"), "/tmp/ledger-sample.xlsx", "--url", BASE,
    "--password", PW, "--yes", "--undated-date", "2026-11-20"]).toString();
  check(/Will add 15 entries/.test(outp) && /created: Alpha Bank, Beta Bank/.test(outp), "import script added 15 entries and created the 2 accounts");
  await p.reload();
  await waitSynced(p);
  check(true, "app synced the imported data");

  // ---- tags ----
  await p.goto(BASE + "/#/tags");
  await p.getByText("Goa", { exact: true }).first().click();
  await p.locator(".hero").waitFor();
  const net = await p.locator(".hero .big").innerText();
  check(net === "₹900.00", `tag page net cost = paid − got back (${net})`);
  const months = await p.locator(".months").innerText();
  check(/November 2026/.test(months), "tag shows the months its entries appear in");
  await p.getByRole("button", { name: "Edit", exact: true }).click();
  await p.getByLabel("Starts").fill("2026-11-18");
  await p.getByLabel("Ends").fill("2026-12-31");
  await p.getByRole("radio", { name: "Automatically between its dates" }).click();
  await p.getByLabel("Default means").fill("Gpay");
  await p.getByRole("button", { name: /^Default account/ }).click(); await p.getByRole("option", { name: "Alpha Bank" }).click();
  await p.getByRole("button", { name: /^Default category/ }).click(); await p.getByRole("option", { name: /Travel/ }).click();
  await p.getByRole("button", { name: "Save tag" }).click();
  await p.locator(".hero .live").waitFor();
  check(true, "tag set to apply between its dates, with defaults");
  await shot(p, "f-tag");

  // ---- pin a tag: top of Tags, one tap in the entry form ----
  await p.getByRole("button", { name: "Pin", exact: true }).click();
  await p.getByRole("button", { name: "Unpin", exact: true }).waitFor();
  await p.goto(BASE + "/#/tags");
  check(/Pinned/i.test(await p.locator(".day").first().innerText()), "pinned tag listed first under Pinned");
  await openForm(p);
  await p.getByRole("button", { name: "Remove tag Goa" }).click();
  check(await p.getByRole("button", { name: "Add pinned tag Goa" }).isVisible(), "pinned tag offered as a one-tap chip in the entry form");
  await p.getByRole("button", { name: "Add pinned tag Goa" }).click();
  check(await p.getByRole("button", { name: "Remove tag Goa" }).isVisible(), "tapping the pinned chip adds the tag");
  await p.keyboard.press("Escape");

  // ---- new entry gets tag + defaults; month page shows it ----
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  check(await p.locator(".banner", { hasText: "is on" }).waitFor({ timeout: 5000 }).then(() => true, () => false), "month page says the trip tag is on");
  await openForm(p);
  await p.getByLabel("Amount", { exact: true }).fill("640");
  await p.locator("#party").fill("Beach Hut");
  const filled = await p.locator(".filled").first().innerText();
  check(/Goa/.test(filled), `defaults shown as coming from the tag (“${filled.trim()}”)`);
  check((await p.locator("#means").inputValue()) === "Gpay", "means filled from tag default");
  check(await p.getByRole("button", { name: "Remove tag Goa" }).isVisible(), "active tag preselected, removable");
  check(await p.getByRole("button", { name: /Travel ✕/ }).isVisible(), "category filled from tag default");
  await shot(p, "f-form-tagdefaults");
  await saveForm(p);
  const row = p.locator(".tx", { hasText: "Beach Hut" });
  check(await row.locator(".tagpill").isVisible(), "new entry shows the tag pill in its month");

  // ---- split / expect money back ----
  await openForm(p);
  await p.getByLabel("Amount", { exact: true }).fill("911.80");
  await p.locator("#party").fill("Rail Co");
  await p.getByRole("button", { name: "+ Split / expect money back" }).click();
  await p.getByLabel("Expect money back from").fill("Meera, Kabir, Nisha, Arjun");
  const shares = await p.locator(".field", { hasText: "Expect money back from" }).innerText();
  check(/Meera ₹182\.36/.test(shares), "split ₹911.80 five ways (incl. me) = ₹182.36 each");
  await saveForm(p);
  await p.goto(BASE + "/#/expected");
  await p.locator(".summary .big").waitFor();
  const back = await p.locator(".summary .big").innerText();
  check(back === "₹729.44", `expected page: coming back = 4 × ₹182.36 (${back})`);

  // settle one via "Received"
  await p.locator(".exp", { hasText: "Meera" }).getByRole("button", { name: "Received" }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
  check((await p.getByLabel("Amount", { exact: true }).inputValue()) === "182.36", "Received opens a prefilled Incoming entry");
  check(await p.getByText("This settles money owed to you").waitFor({ timeout: 5000 }).then(() => true, () => false), "the entry is linked to the expected item");
  await saveForm(p);
  await p.locator(".summary .big", { hasText: "₹547.08" }).waitFor({ timeout: 5000 }).catch(() => {});
  check((await p.locator(".summary .big").innerText()) === "₹547.08", "after settling, ₹547.08 still expected");

  // automatic suggestion when an Incoming entry from that person is added directly
  await openForm(p);
  await p.getByRole("radio", { name: "Received" }).click();
  await p.getByLabel("Amount", { exact: true }).fill("400");
  await p.locator("#party").fill("Kabir");
  await p.locator("#comments").click();
  check(await p.getByText("This settles money owed to you").waitFor({ timeout: 5000 }).then(() => true, () => false), "an Incoming entry from Kabir proposes settling his share");
  await saveForm(p);

  // expected money with a past date -> overdue notification
  await p.getByRole("button", { name: "Expect money" }).click();
  await p.getByLabel("Amount", { exact: true }).fill("122");
  await p.locator("#eparty").fill("Arjun");
  await p.getByLabel("Expected date").fill("2026-11-20");
  await p.locator("#ecomm").fill("Train cancellation fee");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await shot(p, "f-expected");
  await p.getByRole("button", { name: /Notifications, [1-9]\d* unread/ }).waitFor({ timeout: 8000 }).catch(() => {});
  const bell = await p.getByRole("button", { name: /Notifications, \d+ unread/ }).getAttribute("aria-label");
  check(/[1-9]/.test(bell), `bell shows unread notifications (“${bell}”)`);
  await p.getByRole("button", { name: /Notifications/ }).click();
  const overdue = p.locator(".nitem", { hasText: "Arjun was due to pay ₹122.00" });
  check(await overdue.waitFor({ timeout: 5000 }).then(() => true, () => false), "overdue expected money appears as a notification");
  await shot(p, "f-notifications");
  const before = await p.locator(".nitem").count();
  await overdue.getByRole("button", { name: /^Clear/ }).click();
  await p.waitForTimeout(300);
  check((await p.locator(".nitem").count()) === before - 1, "a single notification can be cleared");
  if (before > 1) await p.getByRole("button", { name: "Clear all" }).click();
  await p.waitForTimeout(300);
  check((await p.locator(".nitem").count()) === 0, "Clear all empties the panel");
  await p.keyboard.press("Escape");

  // ---- currencies ----
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  await openForm(p);
  await p.getByRole("button", { name: /^Currency/ }).click(); await p.getByLabel("Search currencies").fill("dollar");
  check(await p.getByRole("option", { name: /USD.*US Dollar/ }).isVisible(), "currency search finds USD by name");
  await p.getByRole("option", { name: /^USD/ }).click();
  await p.getByLabel("Amount", { exact: true }).fill("12.40");
  await p.locator("#party").fill("Uber");
  await p.locator(".conv", { hasText: "≈" }).waitFor({ timeout: 15000 }).catch(() => {});
  const conv = await p.locator(".conv").innerText();
  check(/≈ ₹[\d,]+\.\d\d/.test(conv) && /rate for/.test(conv), `USD converted with the day's rate (“${conv.replace(/\s+/g, " ").trim()}”)`);
  await saveForm(p);

  await ctx.setOffline(true);
  await openForm(p);
  await p.getByRole("button", { name: /^Currency/ }).click(); await p.getByLabel("Search currencies").fill("baht");
  await p.getByRole("option", { name: /^THB/ }).click();
  await p.getByLabel("Amount", { exact: true }).fill("350");
  await p.locator("#party").fill("Tuk tuk");
  await p.waitForTimeout(500);
  check(/no rate yet/.test(await p.locator(".conv").innerText()), "offline with no known rate: says it will be fetched");
  await saveForm(p);
  check(await p.locator(".tx", { hasText: "Tuk tuk" }).getByText("Rate needed").isVisible(), "entry saved and marked Rate needed");
  await shot(p, "f-offline-rate-needed");
  await p.waitForTimeout(2500); // backup file is rewritten after a save

  // ---- backup file (fake picker) written while offline ----
  await p.goto(BASE + "/#/settings");
  await p.getByRole("button", { name: "Choose location" }).click();
  await p.getByText("ledger-unsynced.xlsx").first().waitFor({ timeout: 10000 });
  await p.getByText(/written \d/).waitFor({ timeout: 15000 }).catch(() => {});
  const backupBytes = await p.evaluate(async () => {
    const f = await (await (await navigator.storage.getDirectory()).getFileHandle("ledger-unsynced.xlsx")).getFile();
    return Array.from(new Uint8Array(await f.arrayBuffer()));
  });
  if (backupBytes.length < 2000) console.log("      settings:", (await p.locator(".sgroup", { hasText: "Offline safety" }).innerText()).replace(/\n/g, " | "));
  check(backupBytes.length > 2000, `backup file written while offline (${backupBytes.length} bytes)`);
  await shot(p, "f-settings-backup");
  require("fs").writeFileSync("/tmp/ledger-unsynced.xlsx", Buffer.from(backupBytes));

  // ---- lost phone: restore that file on another device ----
  const lap = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const lp = await lap.newPage();
  lp.on("pageerror", (e) => errors.push(e.message));
  await lp.goto(BASE);
  await lp.getByLabel("Password", { exact: true }).fill(PW);
  await lp.getByRole("button", { name: "Sign in" }).click();
  await lp.locator(".mtitle").waitFor();
  await waitSynced(lp);
  check(!(await serverEntries(lp.request)).some((e) => e.party === "Tuk tuk"), "server does not have the offline entry yet");
  await lp.goto(BASE + "/#/settings");
  await lp.locator('input[type=file][accept=".xlsx"]').setInputFiles("/tmp/ledger-unsynced.xlsx");
  await lp.getByText("Restore preview").waitFor();
  const prev = await lp.locator(".card", { hasText: "Restore preview" }).innerText();
  check(/[1-9]\d* new/.test(prev), `restore preview lists the unsynced changes (“${prev.split("\n")[1]}”)`);
  await shot(lp, "f-restore-preview");
  await lp.getByRole("button", { name: /^Restore \d+/ }).click();
  await lp.getByText(/Restored \d+ change/).waitFor();
  await waitSynced(lp).catch(async () => {
    console.log("      pill:", await lp.locator("button.sync").textContent());
    await lp.locator("button.sync").click();
    console.log("      panel:", (await lp.getByRole("dialog", { name: "Sync" }).innerText()).replace(/\n/g, " | "));
    await lp.keyboard.press("Escape");
  });
  check((await serverEntries(lp.request)).some((e) => e.party === "Tuk tuk" && e.currency === "THB"), "restored entry reached the server from the other device");

  // phone back online: its own queue syncs too, with no duplicates (same op ids), and the THB rate gets filled
  await ctx.setOffline(false);
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  await waitSynced(p, 30000);
  await p.waitForTimeout(3000);
  const tuk = (await serverEntries(p.request)).filter((e) => e.party === "Tuk tuk");
  check(tuk.length === 1, `no duplicate after both devices synced (${tuk.length})`);
  await p.waitForFunction(() => !document.querySelector(".tx .danger"), null, { timeout: 20000 }).catch(() => {});
  const after = (await serverEntries(p.request)).find((e) => e.party === "Tuk tuk");
  check(after && after.amountPaise > 0 && after.fxSource === "daily", `THB rate filled in once online (₹${after ? after.amountPaise / 100 : "?"})`);

  // ---- search, picker, insights, export ----
  await p.getByRole("button", { name: "Search" }).click();
  await p.getByLabel("Search entries").fill("#goa");
  await p.waitForTimeout(300);
  const found = await p.locator(".day", { hasText: "result" }).innerText();
  check(/[1-9]\d* results?/i.test(found), `search by tag (“${found.replace(/\n/g, " ")}”)`);
  await p.getByLabel("Search entries").fill("corner >1000");
  await p.waitForTimeout(300);
  check(/\d+ result/i.test(await p.locator(".day", { hasText: "result" }).innerText()), "search by text and amount");
  await shot(p, "f-search");
  await p.keyboard.press("Escape");
  await p.goto(BASE + "/#/insights");
  await p.locator(".ins-chart").waitFor();
  check(!(await p.getByText("Top places and people").count()), "insights has no places/people list");
  check((await p.locator(".ins-x").first().innerText()).length >= 3, "chart months have full short names");
  await p.locator(".ins-col").last().click();
  check(/\d{4}/.test(await p.locator(".ins-readout").innerText()), "tapping a month shows its numbers");
  const amt = p.locator(".amtx").first();
  if (await amt.count()) { await amt.hover(); check(/₹[\d,]+\.\d\d/.test(await p.locator(".amt-tip").innerText()), "hovering a rounded amount shows the exact amount"); }
  await shot(p, "f-insights");
  await p.getByRole("button", { name: /^Custom/ }).click();
  await p.getByRole("button", { name: "Previous month" }).waitFor();
  for (let i = 0; i < 24 && !(await p.locator(".drp-titles", { hasText: "November 2026" }).count()); i++) await p.getByRole("button", { name: "Previous month" }).click();
  await p.getByRole("gridcell", { name: /Nov 01 2026/ }).click(); await p.getByRole("gridcell", { name: /Nov 30 2026/ }).click();
  await p.getByRole("button", { name: "Show this range" }).click();
  check(/1 Nov – 30 Nov 2026/.test(await p.locator(".drp-btn").innerText()), "custom date range picked with the calendar");
  check((await p.locator(".ins-col").count()) === 1, "custom range limits the chart to its months");
  await shot(p, "f-insights-range");
  const x = await p.request.get(`${BASE}/api/export.xlsx`);
  check(x.ok() && /spreadsheetml/.test(x.headers()["content-type"]) && (await x.body()).length > 5000, "export downloads an .xlsx");

  // ---- desktop dark screenshots ----
  await lp.goto(BASE + "/#/month/2026-11");
  await lp.waitForFunction(() => document.querySelectorAll("table.grid tbody tr").length > 5);
  await shot(lp, "f-desktop-dark-month");
  await lp.goto(BASE + "/#/expected");
  await shot(lp, "f-desktop-dark-expected");

  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
