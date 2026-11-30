//   BASE=... PLAYWRIGHT=... node e2e/ui-audit.e2e.cjs
// UI audit: every page, dialog and dropdown at 360 / 390 (dark) / 1440 px, all three in parallel.
// Each screen is checked for sideways scrolling, content overflowing the right edge, native browser controls,
// browser dialogs and page errors, and screenshotted to /tmp/audit.
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const B = process.env.BASE || 'http://127.0.0.1:8001';  // needs some entries, accounts and a tag (e.g. the sample sheet imported)
const problems = [];
let shots = 0;

async function inspect(p, name, w) {
  const found = await p.evaluate(() => {
    const out = [];
    const de = document.documentElement;
    if (de.scrollWidth > de.clientWidth + 1) out.push(`page scrolls sideways (${de.scrollWidth} > ${de.clientWidth})`);
    const skip = '.catrow,.chips,.rowline,.mgrid,.years,table,.sel-list,.mchart,.legend,.scrim';
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect();
      if (!b.width || b.right <= innerWidth + 1 || el.closest(skip)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      out.push(`overflows right edge: <${el.tagName.toLowerCase()} class="${el.className}"> ${(el.textContent || '').trim().slice(0, 30)}`);
      if (out.length > 5) break;
    }
    for (const s of document.querySelectorAll('select, datalist')) out.push('native control: ' + s.outerHTML.slice(0, 70));
    for (const s of document.querySelectorAll('input[type=checkbox]')) if (!s.closest('.check')) out.push('native checkbox');
    return [...new Set(out)];
  });
  found.forEach((x) => problems.push(`${w}px ${name}: ${x}`));
  shots++;
  await p.screenshot({ path: `/tmp/audit/${w}-${name}.png` });
}

async function run(b, w) {
  const c = await b.newContext({ viewport: { width: w, height: w > 900 ? 900 : 780 }, colorScheme: w === 390 ? 'dark' : 'light' });
  const p = await c.newPage();
  p.on('pageerror', (e) => problems.push(`${w}px page error: ${e.message}`));
  p.on('dialog', (d) => { problems.push(`${w}px browser dialog: ${d.message()}`); d.dismiss(); });
  await p.goto(B);
  await p.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.locator('.mtitle').waitFor({ timeout: 15000 });
  p.setDefaultTimeout(3000);
  await p.getByRole('button', { name: 'Dismiss' }).click().catch(() => {});

  const step = async (label, fn) => { try { await fn(); } catch (e) { problems.push(`${w}px step "${label}" failed: ${e.message.split('\n').slice(0, 3).join(' ')}`); } };
  const go = async (hash, ready) => { await p.goto(B + '/' + hash); await p.locator(ready).first().waitFor(); };
  const close = async () => { for (let i = 0; i < 2 && await p.locator('[role=dialog], .sheet.dock').count(); i++) await p.keyboard.press('Escape'); };
  const shot = (n) => inspect(p, n, w);
  const rowSel = w > 900 ? 'table.grid tbody tr:not(.dayrow)' : '.tx';

  await step('month', async () => { await go('#/month/2026-11', rowSel); await shot('month'); });
  await step('month category filter', async () => {
    await p.getByRole('button', { name: /^Category/ }).first().click(); await p.locator('.chips.sub').waitFor(); await shot('month-catfilter');
  });
  await step('picker', async () => { await p.locator('.mtitle').click(); await p.locator('.mgrid').waitFor(); await shot('picker'); await close(); });
  await step('search', async () => {
    await p.getByRole('button', { name: 'Search' }).click(); await p.getByLabel('Search entries').fill('corner');
    await p.locator('.day', { hasText: /[1-9]\d* result/i }).waitFor(); await shot('search'); await close();
  });
  await step('notifications', async () => { await p.getByRole('button', { name: /Notifications/ }).click(); await p.getByRole('dialog').waitFor(); await shot('notifications'); await close(); });
  await step('sync panel', async () => { await p.locator('button.sync').click(); await p.getByRole('dialog').waitFor(); await shot('sync'); await close(); });
  if (w > 900) await step('detail panel', async () => { await p.locator(rowSel).first().click(); await p.locator('.detail').waitFor(); await shot('detail'); });

  await step('form: currency', async () => {
    await p.getByRole('button', { name: /Add entry|New entry/ }).first().click(); await p.locator('#party').waitFor();
    await p.getByRole('button', { name: /^Currency/ }).click(); await p.getByLabel('Search currencies').fill('dol'); await shot('form-currency');
    await p.getByRole('option', { name: /^USD/ }).click(); await p.getByLabel('Amount', { exact: true }).fill('12.5');
  });
  await step('form: date picker', async () => { await p.getByRole('button', { name: /^Date:/ }).click(); await p.locator('.dp-pop').waitFor(); await shot('form-date');
    await p.locator('.dp-pop').getByRole('button', { name: /^Choose year/ }).click(); await shot('form-date-years');
    await p.locator('.dp-pop').getByRole('gridcell', { name: '2025', exact: true }).click(); await shot('form-date-months'); await p.keyboard.press('Escape'); });
  await step('form: suggestions', async () => { await p.locator('#party').fill('co'); await p.locator('#party-list').waitFor(); await shot('form-suggest'); await p.locator('#party').press('Enter'); });
  await step('form: means list', async () => { await p.locator('#means').fill(''); await p.locator('#means').click(); await p.locator('.field.combo .sel-list').waitFor(); await shot('form-means'); await p.locator('#means').press('Escape'); });
  await step('form: transfer', async () => { await p.getByRole('radio', { name: 'Transfer' }).click(); await p.locator('#from-l').waitFor(); await shot('form-transfer'); await p.getByRole('radio', { name: 'Spent' }).click(); });
  await step('form: tags', async () => { await p.getByRole('button', { name: '+ Tag' }).click(); await p.getByLabel('Find or create a tag').waitFor(); await shot('form-tags'); });
  await step('form: split', async () => {
    await close();
  });
  await step('all entries', async () => { await go('#/all', rowSel); await shot('all'); });
  await step('tags', async () => { await go('#/tags', '.tx'); await shot('tags'); });
  await step('tag page', async () => { await p.locator('.tx').first().click(); await p.locator('.hero').waitFor(); await shot('tag'); });
  await step('tag editor dropdowns', async () => {
    await p.getByRole('button', { name: 'Edit', exact: true }).click(); await p.locator('#tname').waitFor();
    await p.getByRole('button', { name: /^Default currency/ }).click(); await p.getByLabel('Search currencies').fill('yen'); await shot('tageditor-currency');
    await p.getByRole('option', { name: /^JPY/ }).click();
    for (const l of ['Default account', 'Default category']) {
      await p.getByRole('button', { name: new RegExp('^' + l) }).click(); await p.getByRole('listbox').waitFor();
      if (l === 'Default category') await shot('tageditor-open-dropdown');
      await p.getByRole('option').nth(1).click(); await p.getByRole('listbox').waitFor({ state: 'detached' });
    }
    await shot('tageditor'); await close();
  });
  await step('add past entries', async () => { await p.getByRole('button', { name: 'Add past entries' }).click(); await p.getByRole('dialog').waitFor(); await shot('addpast'); await close(); });
  await step('expected', async () => { await go('#/expected', '.summary'); await shot('expected'); });
  await step('expect form', async () => { await p.getByRole('button', { name: 'Expect money' }).click(); await p.locator('#eparty').waitFor(); await shot('expect-form'); await close(); });
  await step('insights', async () => { await go('#/insights', '.ins-chart'); await shot('insights'); await p.locator('.ins-col').nth(-2).click(); await shot('insights-month'); });
  await step('insights custom range', async () => { await p.getByRole('button', { name: /^Custom/ }).click(); await p.getByRole('dialog', { name: 'Choose a date range' }).waitFor();
    await p.locator('.drp-day').nth(3).click(); await p.locator('.drp-day').nth(9).hover(); await shot('insights-range-pick');
    await p.getByRole('dialog', { name: 'Choose a date range' }).getByRole('button', { name: /^Choose month/ }).last().click(); await shot('insights-range-months');
    await p.getByRole('dialog', { name: 'Choose a date range' }).getByRole('gridcell', { name: 'Nov', exact: true }).click();
    await p.locator('.drp-day').nth(9).click(); await p.getByRole('button', { name: 'Show this range' }).click(); await p.locator('.drp-btn.on').waitFor(); await shot('insights-range');
    await p.locator('button.ins-cat').first().click(); await p.locator('.sheet.drill').waitFor(); await p.waitForTimeout(150); await shot('insights-drill'); await close(); });
  await step('settings', async () => { await go('#/settings', '.sgroup'); await shot('settings'); });
  const settingsRow = async (s) => { await p.goto(B + '/#/settings'); await p.reload(); await p.locator('.sgroup').first().waitFor();
    await p.locator('.set-sec-h', { hasText: s }).first().click(); await p.waitForTimeout(150); };
  for (const s of ['Accounts', 'Means', 'Categories', 'notifications'])
    await step('settings ' + s, async () => { await settingsRow(s); await shot('settings-' + s.toLowerCase()); });
  await step('notification threshold dropdown', async () => { await settingsRow('notifications'); await p.getByRole('button', { name: /threshold/ }).first().click(); await p.getByRole('listbox').waitFor(); await shot('notif-threshold'); await p.keyboard.press('Escape'); });
  await step('category editor', async () => { await settingsRow('Categories'); await p.locator('.set-row').first().click(); await p.locator('#cname').waitFor(); await shot('category-editor'); await close(); });
  await step('new category', async () => { await settingsRow('Categories'); await p.locator('.set-group', { hasText: 'Income' }).getByRole('button', { name: 'Add' }).click(); await p.locator('#cname').waitFor(); await shot('category-new'); await close(); });
  await step('account editor', async () => { await settingsRow('Accounts'); await p.locator('.set-row').first().click(); await p.locator('#iname').waitFor(); await shot('account-editor'); await close(); });
  await step('means editor', async () => { await settingsRow('Means'); await p.locator('.set-row').first().click(); await p.locator('#iname').waitFor(); await shot('means-editor'); await close(); });
  if (w < 900) await step('more menu', async () => { await p.getByRole('button', { name: 'More' }).click(); await p.locator('.more-list').waitFor(); await shot('more'); await close(); });
  await step('month picker', async () => { await go('#/month/2026-11', '.mtitle'); await p.locator('.mtitle').click(); await p.locator('.mgrid').waitFor(); await shot('picker-nov'); await close(); });
  await step('split equal', async () => {
    await p.getByRole('button', { name: /Add entry|New entry/ }).first().click(); await p.locator('#party').waitFor();
    await p.getByLabel('Amount', { exact: true }).fill('1200'); await p.locator('#party').fill('Dinner');
    await p.getByRole('button', { name: /Split with people/ }).click(); await p.getByLabel('Add a person').click(); await shot('split-suggest');
    for (const n of ['Meera', 'Kabir']) { await p.getByLabel('Add a person').fill(n); await p.getByLabel('Add a person').press('Enter'); }
    await p.locator('.split').scrollIntoViewIfNeeded(); await shot('split-equal');
    await p.getByRole('radio', { name: 'Enter amounts' }).click(); await shot('split-exact');
    await p.getByRole('button', { name: /^Expected back by/ }).click(); await shot('split-date'); await p.keyboard.press('Escape');
    await close();
  });
  await step('expected detail', async () => { await go('#/expected', '.summary'); const r = p.locator('.exp [role=button]').first(); if (await r.count()) { await r.click(); await p.waitForTimeout(150); await shot('expected-detail'); await close(); } });
  await c.close();
}

(async () => {
  const t = Date.now();
  require('fs').rmSync('/tmp/audit', { recursive: true, force: true });
  require('fs').mkdirSync('/tmp/audit');
  const h = await (await fetch(B + '/api/health')).json().catch(() => ({}));
  if (!h.dbId) { console.log('Not the Ledger server at ' + B); process.exit(2); }
  const b = await chromium.launch();
  await Promise.all([360, 390, 1440].map((w) => run(b, w).catch((e) => problems.push(`${w}px aborted: ${e.message.split('\n')[0]}`))));
  await b.close();
  console.log(problems.length ? problems.join('\n') : 'no problems found');
  console.log(`${shots} screens in ${((Date.now() - t) / 1000).toFixed(0)} s`);
})();
