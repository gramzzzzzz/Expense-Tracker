// End-to-end test: picking a name that exists only in Expected in the new-entry To/From box.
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
const shot = async (p, n) => SHOTS && p.screenshot({ path: `${SHOTS}/n-${n}.png` });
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
  await p.locator("[role=dialog][aria-label='New entry'], [role=region][aria-label='New entry']").first().waitFor();
}
async function saveNew(p) {
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForTimeout(400);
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


const dlg = (p) => p.locator("[role=dialog][aria-label='New entry'], [role=region][aria-label='New entry']").first();
const formState = async (p) => {
  const d = dlg(p);
  await d.locator("[aria-labelledby=acct-l] [role=radio]").first().waitFor();
  const acct = (await d.locator("[aria-labelledby=acct-l] [aria-checked=true]").allInnerTexts()).join();
  const cat = await d.locator("[aria-pressed=true]").allInnerTexts().catch(() => []);
  return JSON.stringify({ means: await p.locator("#means").inputValue().catch(() => ""), acct, cat,
    type: await d.locator("[role=radiogroup][aria-label=Type] [aria-checked=true]").innerText(), filled: await d.locator(".filled").count() });
};
async function addExpected(p, { dir, party, amount, comm }) {
  await p.goto(BASE + "/#/expected");
  await p.getByRole("button", { name: "Expect money" }).click();
  await p.getByRole("radio", { name: dir === "out" ? "I owe" : "Owed to me" }).click();
  await p.getByLabel("Amount", { exact: true }).fill(amount);
  await p.locator("#eparty").fill(party);
  await p.locator("#ecomm").fill(comm || "");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  await p.waitForTimeout(300);
}
const suggRow = (p, name) => p.locator("#party-list .opt", { hasText: name });

(async () => {
  const browser = await chromium.launch();
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const tag = `${w}px:`;
    const sfx = w; // unique names per viewport
    await p.goto(BASE);
    if (w === 390) {
      await p.getByLabel("Password", { exact: true }).fill(PW);
      await p.getByLabel("Repeat password").fill(PW);
      await p.getByRole("button", { name: "Create and continue" }).click();
      await p.locator(".mtitle").waitFor();
      const root = path.join(__dirname, "../..");
      const py = path.join(root, ".venv/bin/python");
      execFileSync(py, [path.join(root, "backend/tests/sample_sheet.py"), "/tmp/ledger-n.xlsx"]);
      execFileSync(py, [path.join(root, "scripts/import_sheet.py"), "/tmp/ledger-n.xlsx", "--url", BASE, "--password", PW, "--yes", "--undated-date", "2026-11-20"]);
      await p.reload();
    } else {
      await p.getByLabel("Password", { exact: true }).fill(PW).catch(() => {});
      await p.getByRole("button", { name: /Unlock|Sign in|Continue/ }).click().catch(() => {});
    }
    await p.locator(".mtitle").waitFor(); await waitSynced(p);
    await p.getByRole("button", { name: "Dismiss" }).click().catch(() => {});

    const [A, B, C, D] = w === 390 ? ["Meera Iyer", "Dev Patel", "Ravi Kumar", "Gone Person"] : ["Lata Rao", "Omar Shah", "Tanvi Joshi", "Lost Friend"];
    const meera = A, dev = B, ravi = C, gone = D;
    const pre = (n, k) => n.slice(0, k);
    await addExpected(p, { dir: "in", party: meera, amount: "400", comm: "Movie" });
    await addExpected(p, { dir: "out", party: dev, amount: "250", comm: "Lunch" });
    await addExpected(p, { dir: "in", party: ravi, amount: "1000", comm: "Trip" });
    await addExpected(p, { dir: "in", party: gone, amount: "100" });
    // delete the last one
    await p.locator(".exp", { hasText: gone }).locator("[role=button]").first().click();
    await p.getByRole("button", { name: "Edit" }).click().catch(() => {});
    await p.getByRole("button", { name: "Delete", exact: true }).click();
    await p.waitForTimeout(300);
    await waitSynced(p);

    // ---- 1. suggestion row and picking by click ----
    await p.goto(BASE + `/#/month/${month}`);
    await openForm(p);
    const s0 = await formState(p);
    await p.locator("#party").fill(pre(meera, 7));
    await suggRow(p, meera).waitFor({ timeout: 3000 }).catch(() => {});
    const row = suggRow(p, meera);
    check(await row.count() === 1, `${tag} the Expected-only name is suggested`);
    check(/From Expected/.test(await row.innerText().catch(() => "")), `${tag} its row says “From Expected”`);
    check((await row.locator(".r").innerText().catch(() => "x")).trim() === "", `${tag} no last amount/date shown for it`);
    const rb = await row.boundingBox(); const lb = await p.locator("#party-list").boundingBox();
    check(rb && lb && rb.x >= lb.x - 1 && rb.x + rb.width <= lb.x + lb.width + 1 && rb.height < 80, `${tag} the row fits the list (${rb && Math.round(rb.height)}px tall)`);
    await shot(p, `sugg-${w}`);
    await row.click();
    check(await p.locator("#party").inputValue() === meera, `${tag} clicking puts the name in To/From`);
    check(await p.locator("#party-list").count() === 0, `${tag} the list closes after picking`);
    const s1 = await formState(p);
    check(s1 === s0, `${tag} nothing else is filled in (means, account, category, type unchanged; no “Filled from”) ${s1 !== s0 ? s0 + " → " + s1 : ""}`);

    // ---- 2. settle offers follow the direction ----
    await p.getByLabel("Amount", { exact: true }).fill("400");
    await p.waitForTimeout(200);
    check(await p.getByLabel(`Settle ${meera}`).count() === 0, `${tag} as Spent, no offer to settle what Meera owes me`);
    await p.getByRole("radio", { name: "Received" }).click();
    await p.waitForTimeout(200);
    check(/This pays back money owed to you/.test(await p.locator(".settle").innerText().catch(() => "")), `${tag} switching to Received offers to settle it`);
    check(await p.getByLabel(`Settle ${meera}`).isChecked().catch(() => false), `${tag} and it's ticked for a new entry`);
    check(await p.getByLabel(`Amount settled for ${meera}`).inputValue().catch(() => "") === "400", `${tag} for the full ₹400`);
    // switching back hides it again
    await p.getByRole("radio", { name: "Spent" }).click(); await p.waitForTimeout(150);
    check(await p.getByLabel(`Settle ${meera}`).count() === 0, `${tag} switching back to Spent removes the offer`);
    await p.getByRole("radio", { name: "Received" }).click(); await p.waitForTimeout(150);
    await shot(p, `settle-${w}`);
    await saveNew(p); await waitSynced(p);
    let s = await server(p.request);
    const mi = s.expected.find((x) => x.party === meera);
    const me = s.entries.find((e) => e.party === meera);
    check(me && me.type === "Incoming" && me.amountPaise === 40000, `${tag} server: a ₹400 Received entry from Meera`);
    check(mi && settledOn(s, mi.id) === 40000, `${tag} server: Meera's ₹400 item is fully settled`);

    // ---- 3. I owe: Spent offers it; keyboard pick ----
    await openForm(p);
    const s2 = await formState(p);
    await p.locator("#party").fill(pre(dev, 6));
    await suggRow(p, dev).waitFor({ timeout: 3000 }).catch(() => {});
    const ghost = await p.locator(".ghost").innerText().catch(() => "");
    check(ghost.trim() === dev.slice(6).trim(), `${tag} ghost text completes the name (${ghost})`);
    await p.locator("#party").press("Enter");
    check(await p.locator("#party").inputValue() === dev, `${tag} Enter picks it`);
    check(await formState(p) === s2, `${tag} keyboard pick fills nothing else either`);
    await p.getByLabel("Amount", { exact: true }).fill("250"); await p.waitForTimeout(200);
    check(/This pays money you owe/.test(await p.locator(".settle").innerText().catch(() => "")) && await p.getByLabel(`Settle ${dev}`).isChecked().catch(() => false), `${tag} as Spent, it offers to settle what I owe Dev (ticked)`);
    await saveNew(p); await waitSynced(p);
    s = await server(p.request);
    const di = s.expected.find((x) => x.party === dev);
    check(di && settledOn(s, di.id) === 25000, `${tag} server: the ₹250 I owed Dev is settled`);

    // ---- 4. part payment for an Expected-only name ----
    await openForm(p);
    await p.getByRole("radio", { name: "Received" }).click();
    await p.locator("#party").fill(pre(ravi, 7));
    await suggRow(p, ravi).click();
    await p.getByLabel("Amount", { exact: true }).fill("300"); await p.waitForTimeout(200);
    check(await p.getByLabel(`Amount settled for ${ravi}`).inputValue().catch(() => "") === "300", `${tag} a ₹300 payment settles ₹300 of Ravi's ₹1,000`);
    await saveNew(p); await waitSynced(p);
    s = await server(p.request);
    const ri = s.expected.find((x) => x.party === ravi);
    check(ri && settledOn(s, ri.id) === 30000, `${tag} server: ₹300 settled, ₹700 still open`);
    await p.goto(BASE + "/#/expected");
    check(/₹700/.test(await p.locator(".exp", { hasText: ravi }).innerText().catch(() => "")) || /₹300/.test(await p.locator(".exp", { hasText: ravi }).innerText().catch(() => "")), `${tag} Expected shows Ravi as part paid`);

    // ---- 5. once there's an entry, the name behaves like any other ----
    await p.goto(BASE + `/#/month/${month}`);
    await openForm(p);
    await p.locator("#party").fill(pre(meera, 7));
    const row2 = suggRow(p, meera);
    await row2.waitFor({ timeout: 3000 }).catch(() => {});
    const t2 = await row2.innerText().catch(() => "");
    check(!/From Expected/.test(t2) && /1×/.test(t2) && /₹400/.test(t2), `${tag} after one entry, Meera's row shows 1× and the last ₹400 (${t2.replace(/\n/g, " | ")})`);
    await row2.click();
    check(/Received/.test(await formState(p)), `${tag} and picking her now switches to Received (her only type)`);
    check(await p.locator("#party-list").count() === 0, `${tag} the list is closed`);
    await p.keyboard.press("Escape");

    // ---- 6. deleted Expected names and "me" ----
    await p.goto(BASE + `/#/month/${month}`);
    await openForm(p);
    await p.locator("#party").fill(pre(gone, 8));
    await p.waitForTimeout(250);
    check(await suggRow(p, gone).count() === 0, `${tag} a deleted Expected item's name is not suggested`);
    await p.locator("#party").fill("my");
    await p.waitForTimeout(250);
    check(!/^Myself$|^Me$/m.test(await p.locator("#party-list").innerText().catch(() => "")), `${tag} me/myself never suggested`);
    await p.keyboard.press("Escape");

    check(!errors.length, `${tag} no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
    await ctx.close();
  }
  await browser.close();
  console.log(failures ? `${failures} check(s) failed` : "all checks passed");
  process.exit(failures ? 1 : 0);
})().catch(async (e) => { console.error(e); process.exit(1); });
