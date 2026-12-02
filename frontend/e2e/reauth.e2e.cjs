// End-to-end test: "Sign in again" after a login proxy (Authelia) session expires must reach the proxy's sign-in page,
// even though the service worker serves every normal page load from the cache.
// Needs a fresh app server and frontend/e2e/fake_authelia.py in front of it:
//   python frontend/e2e/fake_authelia.py 8098 8099 /tmp/authelia-expired &
//   BASE=http://127.0.0.1:8098 FLAG=/tmp/authelia-expired PLAYWRIGHT=... node frontend/e2e/reauth.e2e.cjs
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const BASE = process.env.BASE || "http://127.0.0.1:8098";
const FLAG = process.env.FLAG || "/tmp/authelia-expired";
const SHOTS = process.env.SHOTS || "";
const PW = "correct horse battery";
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) failures++; };
const expire = () => { fs.writeFileSync(FLAG, "1"); try { fs.unlinkSync(FLAG + ".log"); } catch {} };
const proxyLog = () => { try { return fs.readFileSync(FLAG + ".log", "utf8"); } catch { return ""; } };

(async () => {
  try { fs.unlinkSync(FLAG); } catch {}
  const browser = await chromium.launch();
  let first = true;
  for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
    const tag = `${w}px:`;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(BASE);
    if (first) {
      await p.getByLabel("Password", { exact: true }).fill(PW);
      await p.getByLabel("Repeat password").fill(PW);
      await p.getByRole("button", { name: "Create and continue" }).click();
      first = false;
      await p.locator(".mtitle").waitFor();
      const root = path.join(__dirname, "../..");
      const py = path.join(root, ".venv/bin/python");
      execFileSync(py, [path.join(root, "backend/tests/sample_sheet.py"), "/tmp/ledger-r.xlsx"]);
      execFileSync(py, [path.join(root, "scripts/import_sheet.py"), "/tmp/ledger-r.xlsx", "--url", BASE, "--password", PW, "--yes", "--undated-date", "2026-11-20"]);
      await p.reload();
    } else {
      await p.getByLabel("Password", { exact: true }).fill(PW);
      await p.getByRole("button", { name: /Sign in|Unlock|Continue/ }).first().click();
    }
    await p.locator(".mtitle").waitFor();
    // wait for the service worker to take control, so reloads come from the cache like on a real phone
    await p.evaluate(() => navigator.serviceWorker.ready);
    if (!(await p.evaluate(() => !!navigator.serviceWorker.controller))) { await p.reload(); await p.locator(".mtitle").waitFor(); }
    check(await p.evaluate(() => !!navigator.serviceWorker.controller), `${tag} the service worker controls the page`);
    await p.waitForFunction(() => (document.querySelector("button.sync")?.getAttribute("aria-label") || "") === "Everything is synced", null, { timeout: 20000 });

    // Authelia session expires
    expire();
    // the old behaviour, for comparison: a reload is answered by the service worker and never reaches the proxy
    await p.reload(); await p.locator(".mtitle").waitFor();
    check(!/^GET \/ /m.test(proxyLog()) && !p.url().includes("__login"), `${tag} control: a plain reload is served from the cache (why the old button did nothing)`);
    // a sync hits the proxy and shows the banner
    await p.locator("button.sync").click();
    const syncNow = p.getByRole("button", { name: "Sync now" });
    if (await syncNow.count()) await syncNow.click();
    const banner = p.locator(".banner", { hasText: "login session" });
    await banner.waitFor({ timeout: 20000 }).catch(() => {});
    check(await banner.count() === 1, `${tag} the app notices the expired session and shows the banner`);
    await p.keyboard.press("Escape").catch(() => {});
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/reauth-banner-${w}.png` });

    // offline entries made meanwhile must survive
    await p.getByRole("button", { name: /Add entry|New entry/ }).first().click();
    await p.getByLabel("Amount", { exact: true }).fill("77");
    await p.locator("#party").fill(`Offline Cafe ${w}`);
    await p.locator("#comments").click();
    await p.getByRole("button", { name: "Save", exact: true }).click();
    await p.locator("[role=dialog][aria-label='New entry'], [role=region][aria-label='New entry']").first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    check(await p.locator(".tx, tr", { hasText: `Offline Cafe ${w}` }).count() > 0, `${tag} an entry can still be saved on the device while signed out`);

    await banner.getByRole("button", { name: "Sign in again" }).click();
    await p.waitForURL(/__login/, { timeout: 10000 }).catch(() => {});
    check(p.url().includes("/__login") && /Fake Authelia sign-in/.test(await p.content()), `${tag} “Sign in again” lands on the proxy's sign-in page (${p.url()})`);
    check(/rd=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Fapi%2Freauth/.test(p.url()), `${tag} and the proxy will send me back through /api/reauth`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/reauth-login-${w}.png` });

    await p.locator("#go").click();
    await p.locator(".mtitle").waitFor({ timeout: 15000 }).catch(() => {});
    check(new URL(p.url()).pathname === "/", `${tag} after signing in I'm back in the app (${p.url()})`);
    await p.waitForFunction(() => (document.querySelector("button.sync")?.getAttribute("aria-label") || "") === "Everything is synced", null, { timeout: 20000 }).catch(() => {});
    check(await p.locator("button.sync").getAttribute("aria-label") === "Everything is synced", `${tag} and it syncs again`);
    check(await p.locator(".banner", { hasText: "login session" }).count() === 0, `${tag} the banner is gone`);
    const r = await (await p.request.post(`${BASE}/api/sync`, { headers: { "X-Requested-With": "expense-tracker" }, data: { deviceId: "probe" + Date.now(), cursor: 0, ops: [], schema: 1 } })).json();
    check(r.changes.some((c) => c.entity === "entry" && c.data.party === `Offline Cafe ${w}`), `${tag} the entry made while signed out reached the server`);

    // the Sync panel's button does the same
    expire();
    await p.locator("button.sync").click();
    if (await p.getByRole("button", { name: "Sync now" }).count()) await p.getByRole("button", { name: "Sync now" }).click();
    const panelBtn = p.locator(".save", { hasText: "Sign in again" });
    await panelBtn.waitFor({ timeout: 20000 }).catch(() => {});
    if (await panelBtn.count()) await panelBtn.first().click(); else await p.getByRole("button", { name: "Sign in again" }).first().click();
    await p.waitForURL(/__login/, { timeout: 10000 }).catch(() => {});
    check(p.url().includes("/__login"), `${tag} the Sync panel's “Sign in again” also reaches the sign-in page`);
    await p.locator("#go").click();
    await p.locator(".mtitle").waitFor({ timeout: 15000 }).catch(() => {});

    // offline: the app still opens from the cache
    await ctx.setOffline(true);
    await p.reload(); await p.locator(".mtitle").waitFor({ timeout: 10000 }).catch(() => {});
    check(await p.locator(".mtitle").count() === 1, `${tag} with no internet, the app still opens from the cache`);
    await ctx.setOffline(false);

    check(!errors.length, `${tag} no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
    await ctx.close();
  }
  try { fs.unlinkSync(FLAG); } catch {}
  await browser.close();
  console.log(failures ? `${failures} check(s) failed` : "all checks passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
