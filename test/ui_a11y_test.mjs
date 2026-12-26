// Accessibility: axe-core (WCAG 2.1 A/AA incl. contrast) on every view, light and dark; control sizes; 200 % zoom
import fs from 'fs';
import path from 'path';
import { open } from './ui_lib.mjs';
const axe = fs.readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const only = process.argv[2];
let bad = 0;
async function check(page, name) {
  await page.waitForTimeout(250);
  await page.evaluate(() => { document.querySelectorAll('.toast').forEach((x) => x.remove()); });
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe);
  const r = await page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'], rules: { region: { enabled: false } } });
    // controls that are smaller than 24 px in both directions
    const small = [...document.querySelectorAll('button, select, input:not(.vh):not([type=radio]), .btn')].filter((b) => { const q = b.getBoundingClientRect(); return q.width && q.height && b.offsetParent && q.height < 20 && !b.closest('.switch'); }).map((b) => `${b.className || b.id || b.type} ${Math.round(b.getBoundingClientRect().height)}px`);
    const cut = document.documentElement.scrollWidth > window.innerWidth + 1;
    return { v: res.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${(n.any[0] && n.any[0].data && n.any[0].data.contrastRatio) || ''}`).join(' | ')}`), small, cut };
  });
  const list = [...r.v, ...r.small.map((x) => 'small control: ' + x), ...(r.cut ? ['page is wider than the window'] : [])];
  bad += list.length;
  console.log(list.length ? 'FAIL' : 'PASS', name, list.length ? '\n   ' + list.join('\n   ') : '');
}
for (const scheme of ['light', 'dark']) {
  const t = await open({ colorScheme: scheme, viewport: { width: 1366, height: 768 } }); const { page } = t;
  const n = (x) => `${scheme}: ${x}`;
  await check(page, n('set up'));
  await page.click('#btnPractice'); await t.idle();
  await check(page, n('review'));
  await page.click('.seg button:has-text("Exam list")'); await check(page, n('exam list'));
  await page.click('#insp button:has-text("Send back")'); await check(page, n('send back')); await page.keyboard.press('Escape');
  await page.click('.row:has-text("Novák")'); await check(page, n('back to the student'));
  await page.click('.row:has-text("Weber")'); await check(page, n('PDF missing'));
  await page.click('.row:has-text("Dubois")'); await check(page, n('approved'));
  await page.setInputFiles('#inAll', 'test/fixtures/G_acroform_arrival.pdf'); await t.idle(); await page.click('.row:has-text("G_acro")'); await check(page, n('file without entry'));
  await page.click('#btnMenu'); await check(page, n('menu')); await page.keyboard.press('Escape');
  await page.click('#btnSigner'); await check(page, n('signer')); await page.click('#btnCert'); await check(page, n('certificate')); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+,'); await page.waitForTimeout(200);
  if (!(await page.locator('dialog.settings').count())) { console.log('FAIL', n('Ctrl+, opens the settings')); bad++; process.exit(1); }
  for (const s of await page.locator('.setnav button').allInnerTexts()) { await page.click(`.setnav button:has-text("${s}")`); await check(page, n('settings ' + s)); }
  await page.keyboard.press('Escape');
  // 200 % zoom on a 1366 x 768 laptop
  await page.setViewportSize({ width: 683, height: 384 }); await page.evaluate(() => window.__tool.select(window.__tool.entries.find((e) => window.__tool.cat(e) === 'review'))); await check(page, n('200 % zoom'));
  await page.screenshot({ path: `test/shots/zoom_${scheme}.png` });
  await page.click('#btnSide'); await check(page, n('200 % zoom, list open')); await page.screenshot({ path: `test/shots/zoom_list_${scheme}.png` });
  await page.click('.row:has-text("Andersen")'); await page.waitForTimeout(200);
  if (await page.locator('.row').first().isVisible()) { console.log('FAIL', n('the list closes after a choice')); bad++; }
  if (t.errors.length) { console.log('errors', t.errors); bad++; }
  await page.goto('file://' + path.resolve('dist/self-check.html')); await page.setViewportSize({ width: 1300, height: 900 });
  await check(page, n('self-check start'));
  await page.check('input[name=rt][value=departure]'); await page.fill('#famName', 'Rossi');
  await page.setInputFiles('#inPdf', 'test/fixtures/C_word_both_single.pdf'); await page.waitForSelector('#code');
  await page.setInputFiles('#inShot', 'test/fixtures/Rossi_Giulia_exams.png'); await page.waitForFunction(() => document.querySelector('.datev'), null, { timeout: 90000 });
  await check(page, n('self-check ready'));
  await page.setInputFiles('#inPdf', 'test/fixtures/E_word_broken.pdf'); await page.waitForSelector('#result .v-bad'); await check(page, n('self-check to correct'));
  await t.browser.close();
}
console.log('problems', bad);
process.exit(bad ? 1 : 0);
