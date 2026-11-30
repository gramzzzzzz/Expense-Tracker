// Insights end to end, at desktop (1440) and phone (390) sizes. The page's numbers are compared with totals
// worked out here, independently, from the server's data. Needs a fresh server data dir.
//   PLAYWRIGHT=... BASE=http://127.0.0.1:8099 SHOTS=/tmp/shots node e2e/insights.e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const path = require("path");
const { execFileSync } = require("child_process");
const BASE = process.env.BASE || "http://127.0.0.1:8001";
const SHOTS = process.env.SHOTS || "";
const PW = "correct horse battery";
const H = { "X-Requested-With": "expense-tracker" };
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const shot = async (p, n) => SHOTS && p.screenshot({ path: `${SHOTS}/i-${n}.png` });
const _d = new Date();
const pad = (n) => String(n).padStart(2, "0");
const today = `${_d.getFullYear()}-${pad(_d.getMonth() + 1)}-${pad(_d.getDate())}`;
const nowM = today.slice(0, 7);
const shiftM = (m, k) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const inr = (paise) => "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function server(req) {
  const j = await (await req.post(`${BASE}/api/sync`, { headers: H, data: { deviceId: "probe" + Date.now(), cursor: 0, ops: [], schema: 1 } })).json();
  const by = {};
  for (const c of j.changes) (by[c.entity] ??= []).push({ id: c.id, ...c.data });
  return { entries: (by.entry ?? []).filter((e) => !e.deletedAt && e.date && e.type && e.amountPaise > 0 && e.accountId), cats: new Map((by.category ?? []).map((c) => [c.id, c])) };
}
// An independent version of the page's rules: what each tile and row should say.
function expectFor(s, from, to) {
  const g = (e) => e.type === "Incoming" ? "income" : e.type !== "Outgoing" ? null : (s.cats.get(e.categoryId)?.countsAs === "investment" && !s.cats.get(e.categoryId)?.deletedAt) ? "investment" : "expense";
  const tot = { expense: 0, investment: 0, income: 0 }, perIn = {}, rows = { expense: {}, investment: {}, income: {} };
  for (const e of s.entries) {
    if (e.date < from || e.date > to) continue;
    const k = g(e); if (!k) continue;
    tot[k] += e.amountPaise;
    const c = s.cats.get(e.categoryId); const name = c && !c.deletedAt ? c.name + (c.archived ? " (archived)" : "") : "No category";
    rows[k][name] = (rows[k][name] ?? 0) + e.amountPaise;
    if (k === "income") perIn[e.date.slice(0, 7)] = (perIn[e.date.slice(0, 7)] ?? 0) + e.amountPaise;
  }
  let top = null; for (const m of Object.keys(perIn).sort()) if (!top || perIn[m] > top[1]) top = [m, perIn[m]];
  return { tot, rows, top };
}
const waitSynced = (p, ms = 20000) => p.waitForFunction(() => (document.querySelector("button.sync")?.textContent || "").includes("Synced"), null, { timeout: ms });
async function jumpTo(scope, iso) {
  await scope.getByRole("button", { name: /^Choose year/ }).first().click();
  await scope.getByRole("gridcell", { name: iso.slice(0, 4), exact: true }).click();
  await scope.getByRole("gridcell", { name: MON[+iso.slice(5, 7) - 1], exact: true }).click();
}
async function addEntry(p, { date, type, amount, party, cat }) {
  await p.getByRole("button", { name: /Add entry|New entry/ }).first().click();
  await p.locator("#party").waitFor(); // a dialog on phones, the side panel on desktop
  if (type) await p.getByRole("radio", { name: type }).click();
  await p.getByLabel("Amount", { exact: true }).fill(amount);
  await p.locator("#party").fill(party);
  await p.locator("#comments").click();
  if (cat) await p.getByRole("button", { name: new RegExp(`^\\S+ ${cat}$`) }).click();
  if (date) {
    await p.getByRole("button", { name: /^Date:/ }).click();
    await jumpTo(p.locator(".dp-pop"), date);
    await p.locator(".dp-pop").getByRole("gridcell", { name: new Date(date + "T00:00").toDateString() }).click();
    const label = await p.getByRole("button", { name: /^Date:/ }).innerText();
    check(new RegExp(`’${date.slice(2, 4)}`).test(label), `the date button shows the year (“${label.trim()}”)`);
  }
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.locator("#party").waitFor({ state: "detached" });
}
// Exact amount of an <Amt>: its aria-label holds the full figure when the text is rounded.
const exact = (loc) => loc.evaluate((el) => (el.querySelector(".amtx")?.getAttribute("aria-label") ?? el.textContent).trim());

async function verifyPage(p, w, label, from, to) {
  const s = await server(p.request);
  const want = expectFor(s, from, to);
  const tile = (name) => p.locator(".ins-stat", { has: p.locator(".label", { hasText: new RegExp(`^${name}$`) }) });
  check((await exact(tile("Expenses").locator("b"))) === inr(want.tot.expense), `${w}px ${label}: Expenses tile = ${inr(want.tot.expense)}`);
  check((await exact(tile("Investments").locator("b"))) === inr(want.tot.investment), `${w}px ${label}: Investments tile = ${inr(want.tot.investment)}`);
  check((await exact(tile("Received").locator("b"))) === inr(want.tot.income), `${w}px ${label}: Received tile = ${inr(want.tot.income)}`);
  const sub = await tile("Received").locator("small").innerText();
  if (want.top) check(new RegExp(`${MON[+want.top[0].slice(5, 7) - 1]}t? ${want.top[0].slice(0, 4)}`).test(sub), `${w}px ${label}: most received in ${want.top[0]} (tile says “${sub.trim()}”)`);
  // every table: each row matches, and the rows add up to the tile
  for (const [g, title] of [["expense", "Expenses by category"], ["investment", "Investments"], ["income", "Received by category"]]) {
    const card = p.locator(".card", { has: p.locator("h3", { hasText: new RegExp(`^${title}`) }) });
    const rows = await card.locator("button.ins-cat").evaluateAll((els) => els.map((el) => ({ name: el.querySelector(".ell").textContent.slice((el.querySelector(".ins-emo")?.textContent ?? "").length).trim(), amt: (el.querySelector(".amtx")?.getAttribute("aria-label") ?? el.children[2].textContent).trim() })));
    const exp = Object.entries(want.rows[g]).filter(([, v]) => v > 0);
    const ok = exp.length === rows.length && exp.every(([n, v]) => rows.some((r) => r.name === n && r.amt === inr(v)));
    check(ok, `${w}px ${label}: “${title}” rows match (${rows.map((r) => `${r.name} ${r.amt}`).join("; ") || "none"})`);
  }
  return want;
}

async function run(browser, w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(BASE);
  await p.getByLabel("Password", { exact: true }).waitFor();
  await p.waitForTimeout(300);
  if (await p.getByLabel("Repeat password").count()) {
    await p.getByLabel("Password", { exact: true }).fill(PW); await p.getByLabel("Repeat password").fill(PW);
    await p.getByRole("button", { name: "Create and continue" }).click();
  } else { await p.getByLabel("Password", { exact: true }).fill(PW); await p.keyboard.press("Enter"); }
  await p.locator(".mtitle").waitFor();
  await waitSynced(p).catch(() => {});
  await p.getByRole("button", { name: "Dismiss" }).click().catch(() => {});
  return { p, ctx, errors };
}

(async () => {
  const browser = await chromium.launch();
  const root = path.join(__dirname, "../..");
  const py = path.join(root, ".venv/bin/python");

  // ---- desktop: set up, load a made-up sheet, add entries spread over months ----
  const D = await run(browser, 1440, 900);
  execFileSync(py, [path.join(root, "backend/tests/sample_sheet.py"), "/tmp/ledger-i.xlsx"]);
  execFileSync(py, [path.join(root, "scripts/import_sheet.py"), "/tmp/ledger-i.xlsx", "--url", BASE, "--password", PW, "--yes", "--undated-date", today]);
  await D.p.reload(); await D.p.locator(".mtitle").waitFor(); await waitSynced(D.p);
  const m2 = shiftM(nowM, -2), m3 = shiftM(nowM, -3);
  await addEntry(D.p, { date: `${m3}-20`, type: "Received", amount: "100000", party: "Example Corp", cat: "Salary" });      // biggest month received
  await addEntry(D.p, { date: `${m2}-01`, amount: "10000", party: "Index Fund", cat: "Investments" });
  await addEntry(D.p, { date: `${m2}-05`, amount: "4000", party: "Big Dinner", cat: "Food & Dining" });                       // biggest month spent
  await addEntry(D.p, { date: `${m2}-06`, type: "Received", amount: "450", party: "Shopsite", cat: "Refund" });
  await addEntry(D.p, { date: "2024-02-14", amount: "1200", party: "Old Gift", cat: "Gifts & Donations" });
  await waitSynced(D.p);

  for (const [w, ctxp] of [[1440, D]]) {
    const p = ctxp.p;
    await p.goto(BASE + "/#/insights"); await p.locator(".ins-chart").waitFor(); await p.waitForTimeout(300);
    const from12 = `${shiftM(nowM, -11)}-01`, to12 = `${nowM}-31`;
    const want = await verifyPage(p, w, "12 months", from12, to12);
    check(want.top && want.top[0] === m3, `the test data really has its biggest received month in ${m3}`);
    await shot(p, `${w}-12m`);
    // other periods
    await p.getByRole("radio", { name: "All time" }).click(); await p.waitForTimeout(250);
    const s = await server(p.request); const ds = s.entries.map((e) => e.date).sort();
    await verifyPage(p, w, "All time", ds[0], ds.at(-1) > to12 ? ds.at(-1) : to12);
    await p.getByRole("radio", { name: "6 months" }).click(); await p.waitForTimeout(250);
    await verifyPage(p, w, "6 months", `${shiftM(nowM, -5)}-01`, to12);
    // custom range two years back, using the jump
    await p.getByRole("button", { name: /^Custom/ }).click();
    const drp = p.getByRole("dialog", { name: "Choose a date range" });
    await jumpTo(drp, "2025-06"); await drp.getByRole("gridcell", { name: /Jun 01 2025/ }).click();
    await jumpTo(drp, "2025-07"); await drp.getByRole("gridcell", { name: /Jul 31 2025/ }).click();
    await drp.getByRole("button", { name: "Show this range" }).click(); await p.waitForTimeout(250);
    const wc = await verifyPage(p, w, "Jun–Jul 2025", "2025-06-01", "2025-07-31");
    check(wc.tot.income === 10000000 && wc.top[0] === "2025-06", "custom range: ₹1,00,000 received, equal months -> the first (June) is named");
    check((await p.locator(".ins-col").count()) === 2, "custom range: the chart shows 2 months");
    // picking a month in the chart narrows the tables
    await p.getByRole("radio", { name: "12 months" }).click(); await p.waitForTimeout(200);
    await p.locator(".ins-col").nth(9).click(); await p.waitForTimeout(200);
    const scope = await p.locator(".ins-scope").first().innerText();
    check(new RegExp(`${["January","February","March","April","May","June","July","August","September","October","November","December"][+m2.slice(5, 7) - 1]} ${m2.slice(0, 4)}`).test(scope), `tapping ${m2} in the chart scopes the tables to it (${scope.trim()})`);
    const s2 = await server(p.request);
    const wm = expectFor(s2, `${m2}-01`, `${m2}-31`);
    const foodRow = p.locator(".card", { has: p.locator("h3", { hasText: /^Expenses by category/ }) }).locator("button.ins-cat", { hasText: "Food & Dining" });
    check((await exact(foodRow.locator(".r").first())) === inr(wm.rows.expense["Food & Dining"]), `picked month: Food & Dining = ${inr(wm.rows.expense["Food & Dining"])}`);

    // ---- drill-down: list, then details beside it, close, edit ----
    await foodRow.click();
    const drill = p.locator(".sheet.drill");
    await drill.locator(".tx").first().waitFor();
    const blur = await p.locator(".scrim").last().evaluate((e) => getComputedStyle(e).backdropFilter || getComputedStyle(e).webkitBackdropFilter);
    check(/blur/.test(blur), `the page behind the list is blurred (${blur})`);
    const sumTxt = await drill.locator(".drill-sum b").innerText();
    check(sumTxt === inr(wm.rows.expense["Food & Dining"]), `the list total matches the row (${sumTxt})`);
    await drill.locator(".tx", { hasText: "Big Dinner" }).click();
    await drill.locator(".drill-detail .detail").waitFor();
    const lb = await drill.locator(".drill-list").boundingBox(), db = await drill.locator(".drill-detail").boundingBox();
    check(db.x > lb.x + lb.width - 2 && Math.abs(db.y - lb.y) < 40, "desktop: details open beside the list");
    check(!(await p.getByRole("dialog", { name: "Edit entry" }).count()), "tapping an entry does not open the edit form");
    check(/Big Dinner/.test(await drill.locator(".drill-detail").innerText()) && /₹4,000\.00/.test(await drill.locator(".drill-detail").innerText()), "details show the entry");
    await shot(p, `${w}-drill-detail`);
    await drill.locator(".drill-detail").getByRole("button", { name: "Close" }).click();
    check(!(await drill.locator(".drill-detail").count()) && await drill.locator(".tx").first().isVisible(), "X closes the details, the list stays");
    await drill.locator(".tx", { hasText: "Big Dinner" }).click();
    await drill.locator(".drill-detail").getByRole("button", { name: "Edit" }).click();
    check(await p.locator("#party").waitFor({ timeout: 4000 }).then(async () => (await p.locator("#party").inputValue()) === "Big Dinner", () => false), "Edit opens the entry for editing");
    await p.keyboard.press("Escape");
    check(!ctxp.errors.length, `${w}px: no page errors ${ctxp.errors.join(" | ")}`);
  }

  // ---- phone: the same checks, and details replace the list ----
  const M = await run(browser, 390, 844);
  {
    const p = M.p, w = 390;
    await p.goto(BASE + "/#/insights"); await p.locator(".ins-chart").waitFor(); await p.waitForTimeout(300);
    await verifyPage(p, w, "12 months", `${shiftM(nowM, -11)}-01`, `${nowM}-31`);
    await shot(p, `${w}-12m`);
    const nr = p.locator(".card", { has: p.locator("h3", { hasText: /^Received by category/ }) }).locator("button.ins-cat", { hasText: "No category" });
    check(await nr.count() > 0, "received entries without a category have their own row (they used to be missing)");
    await p.locator(".card", { has: p.locator("h3", { hasText: /^Expenses by category/ }) }).locator("button.ins-cat", { hasText: "Food & Dining" }).click();
    const drill = p.locator(".sheet.drill");
    await drill.locator(".tx").first().waitFor();
    await shot(p, `${w}-drill`);
    await drill.locator(".tx", { hasText: "Big Dinner" }).click();
    await drill.locator(".drill-detail .detail").waitFor();
    check(!(await drill.locator(".drill-list").count()), "phone: details replace the list");
    check(!(await p.getByRole("dialog", { name: "Edit entry" }).count()), "phone: tapping an entry does not open the edit form");
    const dd = await drill.locator(".drill-detail").boundingBox();
    check(dd.width <= 390, "phone: details fit the screen");
    await shot(p, `${w}-drill-detail`);
    await drill.locator(".drill-detail").getByRole("button", { name: "Close" }).click();
    check(await drill.locator(".tx").first().isVisible(), "phone: X goes back to the list");
    await drill.locator(".tx", { hasText: "Big Dinner" }).click();
    await drill.locator(".drill-detail").getByRole("button", { name: "Edit" }).click();
    check(await p.getByRole("dialog", { name: "Edit entry" }).waitFor({ timeout: 4000 }).then(() => true, () => false), "phone: Edit opens the entry for editing");
    await p.keyboard.press("Escape");
    // a long breakdown wraps in the details instead of being cut off
    check(!M.errors.length, `${w}px: no page errors ${M.errors.join(" | ")}`);
  }
  await browser.close();
  console.log(failures ? `${failures} check(s) failed` : "all checks passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
