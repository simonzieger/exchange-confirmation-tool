// UI test of the student self-check page
import { chromium } from 'playwright-core';
import path from 'path';

const root = path.resolve('.');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1300, height: 1000 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.goto('file://' + root + '/dist/self-check.html');
await page.waitForTimeout(500);
let fail = 0;
async function check(file, type, want, shot) {
  await page.check(`input[name=rt][value=${type}]`);
  await page.setInputFiles('#inPdf', `test/fixtures/${file}`);
  await page.waitForFunction(() => !document.querySelector('#result').innerText.includes('Checking'), null, { timeout: 30000 });
  await page.waitForTimeout(700);
  const text = await page.locator('#result').innerText();
  const ok = want.every((w) => text.includes(w));
  if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', file, type, '->', text.split('\n').slice(0, 3).join(' | ').slice(0, 140));
  if (shot) await page.screenshot({ path: `test/shots/${shot}.png`, fullPage: false });
}
await check('A_word_arrival.pdf', 'arrival', ['look good'], 'check_ok');
await check('E_word_broken.pdf', 'arrival', ['Not ready', '#STAMP#', 'Small mistakes', '#LASTNAME#'], 'check_bad');
await check('C_word_both_single.pdf', 'both', ['Not ready', 'only one signature field']);
await check('B_word_both_split.pdf', 'both', ['look good', 'arrival part first']);
await check('C_word_both_single.pdf', 'departure', ['look good']);
await check('F_word_empty.pdf', 'arrival', ['Not ready', 'no anchors']);
await check('I_word_checkboxes.pdf', 'arrival', ['look good']);
await check('A_word_arrival.pdf', 'arrival', ['look good']);
console.log('errors', errors);
await browser.close();
process.exit(fail || errors.length ? 1 : 0);
