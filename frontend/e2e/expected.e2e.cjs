// End-to-end test of splits and expected money, checked in the UI and in the server's data after sync.
// Needs a fresh server data dir.  PLAYWRIGHT=... BASE=http://127.0.0.1:8099 SHOTS=/tmp/shots node e2e/expected.e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const path = require("path");
const { execFileSync } = require("child_process");
const BASE = process.env.BASE || "http://127.0.0.1:8001";
const SHOTS = process.env.SHOTS || "";
const PW = "correct horse battery";
const H = { "X-Requested-With": "expense-tracker" };
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const shot = async (p, n) => SHOTS && p.screenshot({ path: `${SHOTS}/x-${n}.png` });
const _d = new Date();
const today = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, "0")}-${String(_d.getDate()).padStart(2, "0")}`;
const month = today.slice(0, 7);

// ---- server view: everything synced, by entity ----
async function server(req) {
  const j = await (await req.post(`${BASE}/api/sync`, { headers: H, data: { deviceId: "probe" + Date.now(), cursor: 0, ops: [], schema: 1 } })).json();
  const by = {};
  for (const c of j.changes) (by[c.entity] ??= []).push({ id: c.id, ...c.data });
  const alive = (k) => (by[k] ?? []).filter((x) => !x.deletedAt);
  return { all: by, entries: alive("entry"), expected: alive("expected"), settlements: alive("settlement"), links: alive("expectedTag").filter((l) => l.present), tags: alive("tag"), cats: alive("category") };
}
const waitSynced = (p, ms = 20000) => p.waitForFunction(() => (document.querySelector("button.sync")?.textContent || "").includes("Synced"), null, { timeout: ms });
const rupees = (paise) => paise / 100;

async function openForm(p) {
  await p.getByRole("button", { name: /Add entry|New entry/ }).first().click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
}
async function saveNew(p) {
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor({ state: "detached" });
}
async function fill(p, { amount, party, type, cat, tag }) {
  if (type) await p.getByRole("radio", { name: type }).click();
  await p.getByLabel("Amount", { exact: true }).fill(amount);
  await p.locator("#party").fill(party);
  await p.locator("#comments").click(); // close suggestions
  if (cat) await p.getByRole("button", { name: new RegExp(`^\\S+ ${cat}$`) }).click();
  if (tag) {
    await p.getByRole("button", { name: "+ Tag" }).click();
    await p.getByLabel("Find or create a tag").fill(tag);
    await p.getByLabel("Find or create a tag").press("Enter");
  }
}
async function addPeople(p, names) {
  for (const n of names) { await p.getByLabel("Add a person").fill(n); await p.getByLabel("Add a person").press("Enter"); }
}
async function openEntry(p, party) {
  await p.goto(BASE + `/#/month/${month}`);
  await p.locator(".tx", { hasText: party }).first().click();
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor();
}
async function expectedTotal(p) {
  await p.goto(BASE + "/#/expected");
  await p.locator(".summary .big").waitFor();
  await p.waitForTimeout(250);
  return p.locator(".summary .big").innerText();
}
const itemsFor = (s, entryId) => s.expected.filter((x) => x.sourceEntryId === entryId);
const settledOn = (s, id) => s.settlements.filter((x) => x.expectedId === id && s.entries.some((e) => e.id === x.entryId)).reduce((a, x) => a + x.amountPaise, 0);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  // ---- fresh ledger with accounts and categories from a made-up sheet ----
  await p.goto(BASE);
  await p.getByLabel("Password", { exact: true }).fill(PW);
  await p.getByLabel("Repeat password").fill(PW);
  await p.getByRole("button", { name: "Create and continue" }).click();
  await p.locator(".mtitle").waitFor();
  const root = path.join(__dirname, "../..");
  const py = path.join(root, ".venv/bin/python");
  execFileSync(py, [path.join(root, "backend/tests/sample_sheet.py"), "/tmp/ledger-x.xlsx"]);
  execFileSync(py, [path.join(root, "scripts/import_sheet.py"), "/tmp/ledger-x.xlsx", "--url", BASE, "--password", PW, "--yes", "--undated-date", "2026-11-20"]);
  await p.reload(); await p.locator(".mtitle").waitFor(); await waitSynced(p);
  await p.getByRole("button", { name: "Dismiss" }).click().catch(() => {});
  const before = await server(p.request);
  const baseExpected = before.expected.length;

  // ================= 1. Equal split including me =================
  await p.goto(BASE + `/#/month/${month}`);
  await openForm(p);
  await fill(p, { amount: "1200", party: "Dinner Place", cat: "Food & Dining", tag: "Weekend" });
  await p.getByRole("button", { name: /Split with people/ }).click();
  const split = p.getByRole("group", { name: "Split this expense" });
  // adding myself is refused, with a reason
  for (const me of ["Me", "myself", "You"]) {
    await p.getByLabel("Add a person").fill(me); await p.getByLabel("Add a person").press("Enter");
    if (process.env.DBG) console.log(JSON.stringify(await split.innerText()));
    check(/already part of the split/.test(await split.innerText()) && !(await split.locator(".split-row:not(.me)").count()), `typing “${me}” doesn't add me as someone who owes`);
  }
  await addPeople(p, ["Meera", "Kabir", "meera"]);
  check(/Meera is already in the split|meera is already in the split/.test(await split.innerText()), "the same person can't be added twice");
  const rows = split.locator(".split-row:not(.me)");
  check((await rows.count()) === 2, "two people in the split, plus the “You” row");
  const meRow = await split.locator(".split-row.me").innerText();
  check(/Your share/.test(meRow) && /₹400\.00/.test(meRow), "my share shown on the You row: ₹400.00");
  check((await split.innerText()).match(/₹400\.00/g).length === 3, "₹1,200 split three ways = ₹400 each");
  await split.getByRole("button", { name: /^Expected back by/ }).click();
  await p.getByRole("button", { name: "In a week" }).click();
  await shot(p, "split-equal");
  await saveNew(p);
  await waitSynced(p);
  let s = await server(p.request);
  const dinner = s.entries.find((e) => e.party === "Dinner Place");
  let items = itemsFor(s, dinner.id);
  check(dinner && dinner.amountPaise === 120000, "the expense itself is saved at the full ₹1,200 (what I paid)");
  check(items.length === 2 && items.every((x) => x.direction === "in" && x.amountPaise === 40000), "server: exactly 2 “owed to me” items of ₹400, none for me");
  check(items.map((x) => x.party).sort().join() === "Kabir,Meera", "server: the items are for Meera and Kabir");
  check(items.every((x) => x.expectedDate && x.expectedDate > today), "server: both carry the expected-back date");
  check(items.every((x) => /Dinner Place/.test(x.comments || "")), "server: items say what they're for (Share of Dinner Place)");
  const weekend = s.tags.find((t) => t.name === "Weekend");
  check(items.every((x) => s.links.some((l) => l.expectedId === x.id && l.tagId === weekend.id)), "server: the items carry the expense's tag");
  check(s.expected.length === baseExpected + 2, "no other expected items were created");
  check((await expectedTotal(p)) === "₹800.00", "Expected page: ₹800 coming back");

  // ================= 2. Equal split without me =================
  await p.goto(BASE + `/#/month/${month}`);
  await openForm(p);
  await fill(p, { amount: "900", party: "Cab Co", cat: "Travel" });
  await p.getByRole("button", { name: /Split with people/ }).click();
  await addPeople(p, ["Meera", "Kabir", "Zoya"]);
  await split.getByText("Include me in the split").click();
  check(/Not sharing the cost/.test(await split.locator(".split-row.me").innerText()), "without me, the You row says I'm not sharing the cost");
  check((await split.innerText()).match(/₹300\.00/g).length === 3, "₹900 among 3 people = ₹300 each");
  await saveNew(p);
  await waitSynced(p);
  s = await server(p.request);
  const cab = s.entries.find((e) => e.party === "Cab Co");
  items = itemsFor(s, cab.id);
  check(items.length === 3 && items.reduce((a, x) => a + x.amountPaise, 0) === 90000, "server: 3 items adding up to the whole ₹900");

  // ================= 3. Exact amounts =================
  await p.goto(BASE + `/#/month/${month}`);
  await openForm(p);
  await fill(p, { amount: "5000", party: "Hill Hotel", cat: "Travel" });
  await p.getByRole("button", { name: /Split with people/ }).click();
  await addPeople(p, ["Meera", "Kabir"]);
  await p.getByRole("radio", { name: "Enter amounts" }).click();
  await p.getByLabel("Amount for Meera").fill("1500");
  await p.getByLabel("Amount for Kabir").fill("4000");
  check(/more than the expense/.test(await split.innerText()), "amounts over the expense are flagged");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  check(await p.getByRole("dialog", { name: "New entry" }).isVisible() && /Split:/.test(await p.locator(".err-text[role=alert]").innerText()), "and saving is blocked");
  await p.getByLabel("Amount for Kabir").fill("2000");
  check(/Your share is what's left:\s*₹1,500\.00/.test(await split.innerText()), "my share = what's left (₹1,500)");
  await saveNew(p);
  await waitSynced(p);
  s = await server(p.request);
  const hotel = s.entries.find((e) => e.party === "Hill Hotel");
  items = itemsFor(s, hotel.id);
  check(items.length === 2 && items.find((x) => x.party === "Meera").amountPaise === 150000 && items.find((x) => x.party === "Kabir").amountPaise === 200000, "server: Meera ₹1,500 and Kabir ₹2,000; nothing for my ₹1,500");
  check((await expectedTotal(p)) === "₹5,200.00", "Expected page: ₹800 + ₹900 + ₹3,500 = ₹5,200");
  const people = await p.locator(".exp-people").innerText();
  check(/Meera[\s\S]*owes you ₹2\.2k/.test(people) && /Kabir[\s\S]*owes you ₹2\.7k/.test(people) && /Zoya[\s\S]*owes you ₹300/.test(people), "By person: Meera ₹2.2k, Kabir ₹2.7k, Zoya ₹300");
  check(!/\bMe\b|You\b/.test(people.replace(/owes you/g, "")), "By person never lists me");
  await shot(p, "by-person");

  // ================= 4. A payback settles oldest first, part payment on the last =================
  await openForm(p);
  await fill(p, { amount: "1000", party: "Meera", type: "Received" });
  const st = p.locator(".settle");
  await st.waitFor();
  const vals = await st.locator("input[inputmode=decimal]").evaluateAll((els) => els.map((e) => e.value));
  check(vals.map(Number).join("|") === "400|300|300", `₹1,000 from Meera: Dinner ₹400, Cab ₹300, then ₹300 of Hotel (${vals.join(", ")})`);
  // over-allocation is blocked
  await st.getByLabel("Amount settled for Meera").nth(2).fill("900");
  check(/more than/.test(await st.innerText()), "settling more than the item or entry is flagged");
  await st.getByLabel("Amount settled for Meera").nth(2).fill("300");
  await saveNew(p);
  await waitSynced(p);
  s = await server(p.request);
  const pay1 = s.entries.find((e) => e.party === "Meera" && e.type === "Incoming");
  const m = (entry) => itemsFor(s, entry.id).find((x) => x.party === "Meera");
  check(settledOn(s, m(dinner).id) === 40000 && settledOn(s, m(cab).id) === 30000 && settledOn(s, m(hotel).id) === 30000, "server: settlements 400 + 300 + 300 linked to Meera's three items");
  check((await expectedTotal(p)) === "₹4,200.00", "Expected: ₹5,200 − ₹1,000 = ₹4,200");
  await p.locator(".exp", { hasText: "Meera" }).filter({ hasText: "Hill Hotel" }).getByRole("button", { name: "Open Meera" }).click();
  const det = p.getByRole("dialog", { name: /Meera, expected money/ });
  const dt = await det.innerText();
  check(/Part paid/.test(dt) && /₹1,200\.00/.test(dt) && /₹300\.00 paid of ₹1,500\.00/.test(dt), "item detail: part paid, ₹1,200 still open");
  check(/Payments[\s\S]*Meera[\s\S]*₹300\.00/.test(dt) && /From the expense[\s\S]*Hill Hotel[\s\S]*Kabir[\s\S]*Your share[\s\S]*₹1,500\.00/.test(dt), "detail: the payment, the source expense, the whole split and my share");
  await shot(p, "detail");
  await p.keyboard.press("Escape");

  // ================= 5. "Received all" for a person =================
  await p.locator(".exp-person", { hasText: "Kabir" }).getByRole("button", { name: "Received all" }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
  check(Number(await p.getByLabel("Amount", { exact: true }).inputValue()) === 2700, "Received all prefills Kabir's ₹2,700");
  await saveNew(p);
  await waitSynced(p);
  s = await server(p.request);
  check(s.expected.filter((x) => x.party === "Kabir").every((x) => settledOn(s, x.id) === x.amountPaise), "server: all of Kabir's items fully settled");
  check((await expectedTotal(p)) === "₹1,500.00", "Expected: ₹1,500 left (Meera ₹1,200, Zoya ₹300)");

  // ================= 6. Editing an entry's split =================
  await openEntry(p, "Hill Hotel");
  await p.getByLabel("Amount for Meera").waitFor();
  check(Number(await p.getByLabel("Amount for Meera").inputValue()) === 1500 && (await p.getByRole("radio", { name: "Enter amounts" }).getAttribute("aria-checked")) === "true", "editing reopens the exact split with its amounts");
  check(/₹300\.00 paid back/.test(await split.innerText()), "and who has already paid back");
  check(!(await split.getByRole("button", { name: "Remove Meera" }).count()), "someone with paybacks can't be removed");
  await p.getByLabel("Amount for Meera").fill("200");
  await p.getByRole("button", { name: "Save changes" }).click();
  check(/already paid back ₹300\.00/.test(await p.locator(".err-text[role=alert]").innerText()), "a share below what was paid back is refused");
  await p.getByLabel("Amount for Meera").fill("1000");
  await p.getByRole("button", { name: "Save changes" }).click();
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ state: "detached" });
  await waitSynced(p);
  s = await server(p.request);
  check(m(hotel).amountPaise === 100000, "server: Meera's Hotel share changed to ₹1,000");
  // remove a person with no paybacks
  await openEntry(p, "Cab Co");
  await split.getByRole("button", { name: "Remove Zoya" }).waitFor();
  check((await p.getByRole("radio", { name: "Split equally" }).getAttribute("aria-checked")) === "true" && /Not sharing the cost/.test(await split.innerText()), "an equal split without me reopens as equal, without me");
  await split.getByRole("button", { name: "Remove Zoya" }).click();
  check((await split.innerText()).match(/₹450\.00/g)?.length === 2, "removing Zoya re-splits ₹900 between the two left");
  await p.getByRole("button", { name: "Save changes" }).click();
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ state: "detached" });
  await waitSynced(p);
  s = await server(p.request);
  check(!s.expected.some((x) => x.party === "Zoya"), "server: Zoya's item is removed");
  const cabItems = itemsFor(s, cab.id);
  check(cabItems.length === 2 && cabItems.every((x) => x.amountPaise === 45000), "server: Meera and Kabir now owe ₹450 each for the cab");
  // add a split to an existing entry that had none
  await openForm(p);
  await fill(p, { amount: "2000", party: "Fuel Stop" });
  await saveNew(p);
  await openEntry(p, "Fuel Stop");
  await p.getByRole("button", { name: /Split with people/ }).click();
  await addPeople(p, ["Arjun"]);
  await p.getByRole("button", { name: "Save changes" }).click();
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ state: "detached" });
  await waitSynced(p);
  s = await server(p.request);
  const fuel = s.entries.find((e) => e.party === "Fuel Stop");
  check(itemsFor(s, fuel.id).length === 1 && itemsFor(s, fuel.id)[0].party === "Arjun" && itemsFor(s, fuel.id)[0].amountPaise === Math.floor(fuel.amountPaise / 2), "a split added to an older entry creates Arjun's half");

  // ================= 7. Deleting a payment reopens what it settled; Undo restores it =================
  const t0 = await expectedTotal(p); // ₹1,500 − ₹500 (hotel share edit) − ₹0 … whatever it is now
  await openEntry(p, "Meera");
  await p.getByRole("button", { name: "Delete" }).click();
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ state: "detached" });
  const undo = p.locator(".toast").getByRole("button", { name: "Undo" });
  const t1 = await expectedTotal(p);
  const toNum = (t) => Number(t.replace(/[₹,]/g, ""));
  check(toNum(t1) === toNum(t0) + 1000, `deleting Meera's ₹1,000 payment reopens ₹1,000 (${t0} → ${t1})`);
  await undo.click();
  await p.waitForTimeout(300);
  check((await expectedTotal(p)) === t0, `Undo restores the payment and its settlements (${t0})`);
  await openEntry(p, "Meera");
  await p.getByRole("button", { name: "Delete" }).click();
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ state: "detached" });
  await waitSynced(p);
  s = await server(p.request);
  check(settledOn(s, m(dinner).id) === 0, "server agrees: with the payment deleted, Meera's Dinner share is open again");

  // ================= 8. Deleting a split expense =================
  await openEntry(p, "Dinner Place");
  await p.getByRole("button", { name: "Delete" }).click();
  const cd = p.getByRole("dialog", { name: "Delete this entry and its split?" });
  await cd.waitFor();
  check(/1 “owed to me” item from this split will be removed too[\s\S]*1 item has paybacks/.test(await cd.innerText()), "Dinner: Meera's unpaid share would go; Kabir's paid share stays");
  await cd.getByRole("button", { name: "Cancel" }).click();
  check(await p.getByRole("dialog", { name: "Edit entry" }).isVisible(), "Cancel keeps the entry (nothing deleted)");
  await p.keyboard.press("Escape");
  await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ state: "detached" });
  await openEntry(p, "Hill Hotel");
  await p.getByRole("button", { name: "Delete" }).click();
  await cd.waitFor().catch(() => {});
  const hotelMsg = await p.getByRole("dialog", { name: "Delete this entry and its split?" }).innerText();
  check(/1 item has paybacks and will stay/.test(hotelMsg), "Hotel: Kabir has paid, so his item stays; Meera's (payment deleted) goes");
  await p.getByRole("dialog", { name: "Delete this entry and its split?" }).getByRole("button", { name: "Delete" }).click();
  await p.waitForTimeout(400);
  await waitSynced(p);
  s = await server(p.request);
  const hotelLeft = s.expected.filter((x) => x.sourceEntryId === hotel.id);
  check(hotelLeft.length === 1 && hotelLeft[0].party === "Kabir", "server: only Kabir's paid item from the deleted Hotel remains");

  // ================= 9. I owe someone; write off; reopen =================
  await p.goto(BASE + "/#/expected");
  await p.getByRole("button", { name: "Expect money" }).click();
  await p.getByRole("radio", { name: "I owe" }).click();
  await p.getByLabel("Amount", { exact: true }).fill("650");
  await p.locator("#eparty").fill("Nisha");
  await p.locator("#ecomm").fill("Concert ticket");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await p.waitForTimeout(300);
  { const sm = await p.locator(".summary").innerText(); check(/You owe\s*₹650/.test(sm), `I owe: ₹650 to Nisha in the summary (${sm.replace(/\n/g, " ")})`); }
  await p.locator(".exp", { hasText: "Nisha" }).getByRole("button", { name: "Paid" }).click();
  await p.getByRole("dialog", { name: "New entry" }).waitFor();
  check((await p.getByRole("radio", { name: "Spent" }).getAttribute("aria-checked")) === "true", "Paid opens a Spent entry");
  check(/This pays money you owe/.test(await p.locator(".settle").innerText()), "linked as paying money I owe");
  await saveNew(p);
  await p.waitForTimeout(300);
  check(/You owe\s*₹0/.test(await p.locator(".summary").innerText()), "after paying, I owe nothing");
  const arjun = p.locator(".exp", { hasText: "Arjun" }).filter({ hasText: "Fuel Stop" });
  await arjun.getByRole("button", { name: "Open Arjun" }).click();
  await p.getByRole("button", { name: "Write off" }).click();
  await p.getByRole("textbox", { name: "Write this off?" }).fill("Forgave it");
  await p.getByRole("dialog", { name: "Write this off?" }).getByRole("button", { name: "Write off" }).click();
  await p.waitForTimeout(300);
  { const t = await p.getByRole("dialog", { name: /Arjun, expected money/ }).innerText().catch((e) => "ERR " + e.message.slice(0, 80)); check(/Written off[\s\S]*Forgave it/.test(t), `written off with the reason shown (${t.slice(0, 160).replace(/\n/g, " ")})`); }
  await p.getByRole("button", { name: "Reopen" }).click();
  await p.waitForTimeout(300);
  check(/Open/.test(await p.getByRole("dialog", { name: /Arjun, expected money/ }).locator(".badge").innerText()), "reopened");
  await p.keyboard.press("Escape");

  // ================= 10. Offline split syncs later =================
  await p.goto(BASE + `/#/month/${month}`);
  await ctx.setOffline(true);
  await openForm(p);
  await fill(p, { amount: "600", party: "Offline Cafe" });
  await p.getByRole("button", { name: /Split with people/ }).click();
  await addPeople(p, ["Meera"]);
  await saveNew(p);
  check((await expectedTotal(p)).length > 0 && await p.locator(".exp", { hasText: "Offline Cafe" }).isVisible(), "offline: the split item shows in Expected straight away");
  await ctx.setOffline(false);
  await p.getByRole("button", { name: /Synced|waiting|Offline|Sync/ }).first().click().catch(() => {});
  await p.keyboard.press("Escape");
  await waitSynced(p, 30000);
  s = await server(p.request);
  const cafe = s.entries.find((e) => e.party === "Offline Cafe");
  check(cafe && itemsFor(s, cafe.id).length === 1 && itemsFor(s, cafe.id)[0].amountPaise === 30000, "back online: the entry and Meera's ₹300 reach the server");

  // ================= 11. Export agrees with the app =================
  const x = await p.request.get(`${BASE}/api/export.xlsx`);
  require("fs").writeFileSync("/tmp/ledger-x-export.xlsx", await x.body());
  const rowsOut = JSON.parse(execFileSync(py, ["-c", `
import json, openpyxl
ws = openpyxl.load_workbook("/tmp/ledger-x-export.xlsx")["Expected"]
print(json.dumps([[str(c) if c is not None else "" for c in r] for r in ws.iter_rows(min_row=2, values_only=True)]))`]).toString());
  const kabirHotel = rowsOut.find((r) => r[0] === "Kabir" && Number(r[2]) === 2000);
  check(kabirHotel && kabirHotel[5] === "settled", `export: Kabir's Hotel item is settled (${JSON.stringify(rowsOut.filter((r) => r[0] === "Kabir"))})`);
  check(!rowsOut.some((r) => /^(me|you|myself)$/i.test(r[0])), "export: no item for me");
  const kabirCab = rowsOut.find((r) => r[0] === "Kabir" && /Cab Co/.test(r[6]));
  check(kabirCab && Number(kabirCab[2]) === 450 && Number(kabirCab[4]) === 300 && kabirCab[5] === "partly settled", "export: after Zoya left the cab split, Kabir owes ₹450 with his ₹300 still counted (₹150 open)");
  check(rowsOut.some((r) => r[0] === "Nisha" && r[1] === "I owe" && r[5] === "settled"), "export: Nisha (I owe) settled");

  // ================= 12. Month summary stays aligned with investments and several tags =================
  await p.goto(BASE + `/#/month/${month}`);
  for (const [amt, party, cat, tag] of [["105000", "Gold Store", "Investments", "Wedding gifts for the family"], ["25000", "Index Fund", "Investments", null], ["1800", "Train", "Travel", "Coorg long weekend trip"]]) {
    await openForm(p); await fill(p, { amount: amt, party, cat, tag: tag || undefined }); await saveNew(p);
  }
  for (const [w, h] of [[360, 780], [390, 844], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.goto(BASE + `/#/month/${month}`); await p.locator(".sum-chips").waitFor(); await p.waitForTimeout(200);
    const g = await p.evaluate(() => {
      const r = (e) => e.getBoundingClientRect();
      const chips = [...document.querySelectorAll(".sum-chip")].map((e) => ({ h: r(e).height, t: e.textContent, over: e.scrollWidth > e.clientWidth + 1 }));
      const stats = [...document.querySelectorAll(".summary .stat")].map((e) => r(e));
      const big = r(document.querySelector(".summary .big"));
      const sum = r(document.querySelector(".summary"));
      const firstStat = stats[0];
      const overlap = big.right > firstStat.left - 2 && big.top < firstStat.bottom && big.bottom > firstStat.top;
      return { overlap, chips, statTops: stats.map((x) => Math.round(x.top)), statHeights: stats.map((x) => Math.round(x.height)), bigH: big.height, wide: [...document.querySelectorAll(".summary *")].some((e) => r(e).right > sum.right + 1) };
    });
    check(g.chips.length >= 4, `${w}px: expenses, investments and the tag shares are shown (${g.chips.length} chips)`);
    check(g.chips.every((c) => c.h <= 30), `${w}px: every chip stays on one line (${g.chips.map((c) => Math.round(c.h)).join(", ")} px)`);
    const rowsOfStats = [...new Set(g.statTops)];
    check(new Set(g.statHeights).size === 1, `${w}px: the stat cards are all the same height (${g.statHeights.join(", ")})`);
    check(w < 400 ? rowsOfStats.length <= 2 : rowsOfStats.length === 1, `${w}px: stat cards line up (${rowsOfStats.length} row(s))`);
    check(g.bigH < 50, `${w}px: the total stays on one line`);
    check(!g.overlap, `${w}px: the total doesn't run into the stat cards`);
    check(!g.wide, `${w}px: nothing sticks out of the summary card`);
    await shot(p, `summary-${w}`);
  }
  await p.setViewportSize({ width: 390, height: 844 });

  // ================= One shared, live name list for To/From, split people and Expected =================
  await p.goto(BASE + "/#/expected");
  await p.getByRole("button", { name: "Expect money" }).click();
  await p.getByLabel("Amount", { exact: true }).fill("120");
  await p.locator("#eparty").fill("Ishaan Rao");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await p.waitForTimeout(300);
  await p.goto(BASE + `/#/month/${month}`);
  await openForm(p);
  await p.locator("#party").fill("Ish");
  check(/Ishaan Rao/.test(await p.locator(".sugg").innerText().catch(() => "")), "a name added in Expected is suggested in the new-entry To/From box");
  await p.locator("#comments").click();
  await p.getByLabel("Amount", { exact: true }).fill("300");
  await p.locator("#party").fill("Lunch Spot");
  await p.locator("#comments").click();
  await p.getByRole("button", { name: /Split with people/ }).click();
  const sp = p.getByRole("group", { name: "Split this expense" });
  await p.getByLabel("Add a person").fill("me");
  check(!/\bMe\b|Myself/.test(await sp.locator(".split-sugg").innerText().catch(() => "")), "the split never suggests me");
  await p.getByLabel("Add a person").fill("");
  await addPeople(p, ["Tara Sen"]);
  await saveNew(p);
  await waitSynced(p);
  await p.goto(BASE + "/#/expected");
  await p.getByRole("button", { name: "Expect money" }).click();
  await p.locator("#eparty").fill("Tar");
  check(/Tara Sen/.test(await p.locator(".sugg").innerText().catch(() => "")), "a person first added in a split is suggested in the Expected form");
  await p.locator("#eparty").fill("Lunch");
  check(/Lunch Spot/.test(await p.locator(".sugg").innerText().catch(() => "")), "the Expected form also knows entry names (Lunch Spot)");
  await p.keyboard.press("Escape");
  const names = async (sel) => { await p.waitForTimeout(250); return p.locator(sel).evaluateAll((os) => os.filter((o) => !o.classList.contains("new")).map((o) => { const d = o.children[1]; return (d.firstElementChild || d).textContent.trim(); })); };
  const lists = {};
  for (const q of ["k", "Me", "ish", "zo"]) {
    await p.goto(BASE + "/#/expected");
    await p.getByRole("button", { name: "Expect money" }).click();
    await p.locator("#eparty").fill(q);
    const ex = await names(".sugg .opt");
    await p.keyboard.press("Escape");
    await p.goto(BASE + `/#/month/${month}`);
    await openForm(p);
    await p.locator("#party").fill(q);
    const en = await names("#party-list .opt");
    await p.locator("#comments").click();
    await p.getByRole("button", { name: /Split with people/ }).click();
    await p.getByLabel("Add a person").fill(q);
    const sp2 = await names(".split-sugg .opt");
    await p.keyboard.press("Escape");
    check(JSON.stringify(en) === JSON.stringify(ex) && JSON.stringify(en) === JSON.stringify(sp2) && (q === "zo" || en.length > 0), `typing “${q}” gives the same list in the entry, split and Expected boxes (${en.join(", ")} | ${sp2.join(", ")} | ${ex.join(", ")})`);
  }

  check(!errors.length, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
  console.log(failures ? `${failures} check(s) failed` : "all checks passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
