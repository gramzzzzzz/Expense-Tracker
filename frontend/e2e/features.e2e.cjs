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


// Pick a date in our calendar by jumping: year -> month -> day (no clicking month by month).
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
async function jumpTo(scope, iso) {
  await scope.getByRole("button", { name: /^Choose year/ }).first().click();
  await scope.getByRole("gridcell", { name: iso.slice(0, 4), exact: true }).click();
  await scope.getByRole("gridcell", { name: MON[+iso.slice(5, 7) - 1], exact: true }).click();
}
async function pickDate(p, label, iso) {
  await p.getByRole("button", { name: new RegExp("^" + label + ":") }).click();
  const pop = p.locator(".dp-pop");
  await jumpTo(pop, iso);
  await pop.getByRole("gridcell", { name: new Date(iso + "T00:00").toDateString() }).click();
}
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
  await pickDate(p, "Starts", "2026-11-18");
  await pickDate(p, "Ends", "2026-12-31");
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

  // ---- split with people ----
  await openForm(p);
  await p.getByLabel("Amount", { exact: true }).fill("911.80");
  await p.locator("#party").fill("Rail Co");
  await p.getByRole("button", { name: /Split with people/ }).click();
  for (const n of ["Meera", "Kabir", "Nisha", "Arjun"]) { await p.getByLabel("Add a person").fill(n); await p.getByLabel("Add a person").press("Enter"); }
  const split = p.getByRole("group", { name: "Split this expense" });
  const sharesTxt = await split.innerText();
  check((sharesTxt.match(/₹182\.36/g) || []).length === 5, "split ₹911.80 equally five ways (me + 4) = ₹182.36 each");
  check(/₹729\.44\s*coming back from 4 people/.test(sharesTxt), "split summary: ₹729.44 coming back from 4 people");
  await split.getByText("Include me in the split").click();
  check(/₹227\.95/.test(await split.innerText()), "without me, ₹911.80 is shared by the 4 people");
  await split.getByText("Include me in the split").click();
  await split.getByRole("button", { name: "Expected back by: No date" }).click();
  await p.getByRole("button", { name: "In a week" }).click();
  await shot(p, "f-split-equal");
  await saveForm(p);
  await p.goto(BASE + "/#/expected");
  await p.locator(".summary .big").waitFor();
  const back = await p.locator(".summary .big").innerText();
  check(back === "₹729.44", `expected page: coming back = 4 × ₹182.36 (${back})`);
  check(await p.locator(".exp", { hasText: "Meera" }).getByText(/^By /).isVisible(), "split items carry the expected-back date");

  // exact amounts, and a part payment
  await openForm(p);
  await p.getByLabel("Amount", { exact: true }).fill("1500");
  await p.locator("#party").fill("Dinner Place");
  await p.getByRole("button", { name: /Split with people/ }).click();
  for (const n of ["Meera", "Zoya"]) { await p.getByLabel("Add a person").fill(n); await p.getByLabel("Add a person").press("Enter"); }
  await p.getByRole("radio", { name: "Enter amounts" }).click();
  await p.getByLabel("Amount for Meera").fill("400");
  await p.getByLabel("Amount for Zoya").fill("1200");
  check(/more than the expense/.test(await p.getByRole("group", { name: "Split this expense" }).innerText()), "exact amounts over the total are flagged");
  await p.getByLabel("Amount for Zoya").fill("650");
  check(/Your share is what's left:\s*₹450\.00/.test(await p.getByRole("group", { name: "Split this expense" }).innerText()), "exact split: my share is what's left (₹450)");
  await shot(p, "f-split-exact");
  await saveForm(p);
  await p.goto(BASE + "/#/expected");
  await p.locator(".exp-people").waitFor();
  check(/Meera[\s\S]*owes you ₹582/.test(await p.locator(".exp-people").innerText()), "by person: Meera owes ₹582.36 across both splits");
  await shot(p, "f-expected-people");
  await p.locator(".exp-person", { hasText: "Meera" }).getByRole("button", { name: "Received all" }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
  check((await p.getByLabel("Amount", { exact: true }).inputValue()) === "582.36", "Received all prefills the person's total");
  await p.getByLabel("Amount", { exact: true }).fill("300");
  await p.waitForTimeout(300);
  const st = p.locator(".settle");
  check(/This pays back money owed to you/.test(await st.innerText()), "the entry offers to settle Meera's items");
  check(await st.getByLabel("Amount settled for Meera").first().inputValue() === "182.36", "oldest item settled first");
  check(await st.getByLabel("Amount settled for Meera").nth(1).inputValue() === "117.64", "the rest of ₹300 goes to the next item (part payment)");
  await shot(p, "f-settle");
  await saveForm(p);
  await p.locator(".exp", { hasText: "Meera" }).filter({ hasText: "Dinner Place" }).getByRole("button", { name: "Open Meera" }).click();
  const det = p.getByRole("dialog", { name: /Meera, expected money/ });
  await det.waitFor();
  const dt = await det.innerText();
  check(/₹282\.36/.test(dt) && /₹117\.64 paid of ₹400\.00/.test(dt), "detail shows still open ₹282.36 and the part payment");
  check(/From the expense[\s\S]*Dinner Place[\s\S]*Zoya[\s\S]*Your share/.test(dt), "detail shows the source expense and the whole split");
  await shot(p, "f-expected-detail");
  await p.keyboard.press("Escape");

  // deleting the payment entry reopens the items; Undo brings it back
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  await p.locator(".tx", { hasText: "Meera" }).first().click();
  if (await p.locator(".detail").count()) await p.locator(".detail").getByRole("button", { name: "Edit" }).click();
  await p.getByRole("button", { name: "Delete" }).click();
  await p.goto(BASE + "/#/expected"); await p.locator(".summary .big").waitFor();
  check((await p.locator(".summary .big").innerText()) === "₹1,779.44", `deleting the payment reopens what it settled (${await p.locator(".summary .big").innerText()})`);

  // editing the expense's split, and deleting it removes the unpaid items
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  await p.locator(".tx", { hasText: "Dinner Place" }).first().click();
  if (await p.locator(".detail").count()) await p.locator(".detail").getByRole("button", { name: "Edit" }).click();
  await p.getByLabel("Amount for Zoya").waitFor();
  check((await p.getByLabel("Amount for Zoya").inputValue()) === "650", "editing an entry shows its split");
  await p.getByLabel("Amount for Zoya").fill("700");
  await p.getByRole("button", { name: "Save changes" }).click();
  await p.waitForTimeout(400);
  await p.goto(BASE + "/#/expected"); await p.locator(".summary .big").waitFor();
  check((await p.locator(".summary .big").innerText()) === "₹1,829.44", "changing a share in the entry updates the expected item");
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  await p.locator(".tx", { hasText: "Dinner Place" }).first().click();
  if (await p.locator(".detail").count()) await p.locator(".detail").getByRole("button", { name: "Edit" }).click();
  await p.getByRole("button", { name: "Delete" }).click();
  const cd = p.getByRole("dialog", { name: "Delete this entry and its split?" });
  check(await cd.waitFor({ timeout: 4000 }).then(() => true, () => false), "deleting a split expense asks first");
  await shot(p, "f-split-delete");
  await cd.getByRole("button", { name: "Delete" }).click();
  await p.goto(BASE + "/#/expected"); await p.locator(".summary .big").waitFor();
  await p.waitForTimeout(500); { const v = await p.locator(".summary .big").innerText(); check(v === "₹729.44", `deleting a split expense removes its unpaid items (${v})`); await shot(p, "f-after-del"); }

  // settle one via "Received"
  await p.locator(".exp", { hasText: "Meera" }).getByRole("button", { name: "Received" }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
  check((await p.getByLabel("Amount", { exact: true }).inputValue()) === "182.36", "Received opens a prefilled Incoming entry");
  check(await p.getByText("This pays back money owed to you").waitFor({ timeout: 5000 }).then(() => true, () => false), "the entry is linked to the expected item");
  await saveForm(p);
  await p.locator(".summary .big", { hasText: "₹547.08" }).waitFor({ timeout: 5000 }).catch(() => {});
  check((await p.locator(".summary .big").innerText()) === "₹547.08", "after settling, ₹547.08 still expected");

  // automatic suggestion when an Incoming entry from that person is added directly
  await openForm(p);
  await p.getByRole("radio", { name: "Received" }).click();
  await p.getByLabel("Amount", { exact: true }).fill("400");
  await p.locator("#party").fill("Kabir");
  await p.locator("#comments").click();
  check(await p.getByText("This pays back money owed to you").waitFor({ timeout: 5000 }).then(() => true, () => false), "an Incoming entry from Kabir proposes settling his share");
  check((await p.getByLabel("Amount settled for Kabir").inputValue()) === "182.36", "only his open share is settled, not the whole ₹400");
  await saveForm(p);

  // expected money with a past date -> overdue notification
  await p.getByRole("button", { name: "Expect money" }).click();
  await p.getByLabel("Amount", { exact: true }).fill("122");
  await p.locator("#eparty").fill("Arjun");
  await pickDate(p, "Expected date", "2026-11-20");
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

  // ---- entry date with our calendar (no native picker), years back via the jump ----
  await openForm(p);
  check(!(await p.locator('.sheet input[type="date"], .dock input[type="date"]').count()), "the entry form has no native date input");
  await pickDate(p, "Date", "2024-02-14");
  check(/14 Feb/.test(await p.getByRole("button", { name: /^Date:/ }).innerText()), "Pick date: jumped to 14 Feb 2024 in three taps");
  await shot(p, "f-form-date");
  await p.keyboard.press("Escape"); await p.keyboard.press("Escape");

  // ---- currencies ----
  await p.goto(BASE + `/#/month/${today.slice(0, 7)}`);
  await openForm(p);
  await p.getByRole("button", { name: /^Currency/ }).click();
  { const fs = await p.getByLabel("Search currencies").evaluate((e) => parseFloat(getComputedStyle(e).fontSize)); const w = await p.locator(".cur-list").evaluate((e) => e.getBoundingClientRect().width);
    check(fs <= 16 && w <= 320, `currency list is compact (search ${fs}px, list ${Math.round(w)}px wide)`); }
  await p.getByLabel("Search currencies").fill("dollar");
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
  const drp = p.getByRole("dialog", { name: "Choose a date range" });
  await jumpTo(drp, "2023-03");
  check(await drp.getByRole("gridcell", { name: /Mar 01 2023/ }).isVisible(), "range picker jumps straight to March 2023 (year, then month)");
  await jumpTo(drp, "2026-11");
  await p.getByRole("gridcell", { name: /Nov 01 2026/ }).click(); await p.getByRole("gridcell", { name: /Nov 30 2026/ }).click();
  await p.getByRole("button", { name: "Show this range" }).click();
  check(/1 Nov – 30 Nov 2026/.test(await p.locator(".drp-btn").innerText()), "custom date range picked with the calendar");
  check((await p.locator(".ins-col").count()) === 1, "custom range limits the chart to its months");
  await shot(p, "f-insights-range");
  await p.locator("button.ins-cat").first().click();
  const drill = p.locator(".sheet.drill");
  await drill.locator(".tx").first().waitFor({ timeout: 4000 }).catch(() => {});
  const dn = await drill.locator(".tx").count();
  const sumTxt = await drill.locator(".drill-sum").innerText();
  check(dn > 0 && new RegExp(`${dn} entr`).test(sumTxt), `tapping a category lists its entries for the range (${dn})`);
  await shot(p, "f-insights-drill");
  await drill.locator(".tx").first().click();
  check(await drill.locator(".drill-detail .detail").waitFor({ timeout: 4000 }).then(() => true, () => false) && !(await p.getByRole("dialog", { name: "Edit entry" }).count()), "an entry in the list shows its details (not the edit form)");
  await drill.locator(".drill-detail").getByRole("button", { name: "Edit" }).click();
  check(await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ timeout: 4000 }).then(() => true, () => false), "Edit in the details opens it for editing");
  await p.keyboard.press("Escape");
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
