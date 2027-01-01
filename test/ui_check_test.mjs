// UI test of the student self-check page
import { chromium } from 'playwright-core';
import path from 'path';
import fs from 'fs';
import { selfCheckCode } from '../src/core.js';

const root = path.resolve('.');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1300, height: 1000 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.goto('file://' + root + '/dist/self-check.html');
await page.waitForTimeout(500);
let fail = 0;
async function check(file, type, want, shot, dir = 'test/fixtures') {
  await page.check(`input[name=rt][value=${type}]`);
  await page.setInputFiles('#inPdf', `${dir}/${file}`);
  await page.waitForFunction(() => !document.querySelector('#result').innerText.includes('Checking'), null, { timeout: 30000 });
  await page.waitForTimeout(700);
  const text = await page.locator('#result').innerText();
  const ok = want.every((w) => text.includes(w));
  if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', file, type, '->', text.split('\n').slice(0, 3).join(' | ').slice(0, 140));
  if (want.includes('look good') && file !== 'scan.pdf') {
    const shown = await page.locator('#code').innerText();
    const exp = selfCheckCode(new Uint8Array(fs.readFileSync(`${dir}/${file}`)), type);
    if (shown !== exp) { fail++; console.log('FAIL code', shown, '!=', exp); } else console.log('PASS code', shown);
  }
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
await check('B_word_both_split.out.pdf', 'both', ['look good', 'do not need a new code'], 'check_phase2', 'test/out');
// exam list screenshot
async function shotCheck(file, family, want) {
  await page.fill('#famName', family);
  await page.setInputFiles('#inShot', file);
  await page.waitForFunction((f) => { const t = document.querySelector('#shotResult').innerText; return !t.includes('Reading your screenshot') && (t.includes(f) || t.includes('Rename the file')); }, file.split('/').pop(), { timeout: 60000 });
  await page.waitForTimeout(1500);
  const text = await page.locator('#shotResult').innerText();
  const ok = want.every((w) => text.includes(w));
  if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', 'screenshot', file, family, '->', text.replace(/\n/g, ' | ').slice(0, 220));
}
await shotCheck('test/fixtures/Rossi_Giulia_exams.png', 'Rossi', ['is fine', 'Readable', 'is visible', 'Possible retake: 02.10.2026', '05.08.2026']);
await page.screenshot({ path: 'test/shots/check_shot.png', fullPage: true });
fs.copyFileSync('test/fixtures/Rossi_Giulia_exams.png', 'test/out/Screenshot 2026.png');
await shotCheck('test/out/Screenshot 2026.png', 'Bianchi', ['Rename the file', 'was not found on the screenshot']);
// PDF with a wrong file name: no code
fs.copyFileSync('test/fixtures/A_word_arrival.pdf', 'test/out/scan.pdf');
await check('scan.pdf', 'arrival', ['Rename your file'], null, 'test/out');
await check('A_word_arrival.out.pdf', 'arrival', ['already signed and complete'], null, 'test/out');
console.log('errors', errors);
await browser.close();
process.exit(fail || errors.length ? 1 : 0);
