import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const root = path.resolve('.');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.goto('file://' + root + '/dist/confirmation-tool.html');
await page.waitForTimeout(800);
await page.screenshot({ path: 'test/shots/0_settings_open.png' });

// settings via the test hook (the dialog opened at start: close it)
await page.keyboard.press('Escape');
const stamp = 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64');
await page.evaluate((stampUrl) => {
  const s = window.__tool.settings;
  window.__tool.settings = { ...s, hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', faculty: 'Faculty of Informatics', contact: 'incoming@example.edu', place: 'Example City', stampDataUrl: stampUrl, ownerPassword: 'test-owner-pw', address: 'Example Street 1, 12345 Example City',
    profiles: [{ label: 'Responsible person', name: 'Responsible Person', position: 'Exchange Coordinator', pp: false }, { label: 'Team member (p.p.)', name: 'Responsible Person', position: 'Exchange Coordinator', pp: true }], activeProfile: 1 };
}, stamp);
await page.fill('#procDate', '2026-12-10');
await page.dispatchEvent('#procDate', 'change');
await page.setInputFiles('#inCsv', 'test/fixtures/export.csv');
await page.waitForTimeout(300);
const pdfs = ['A_word_arrival', 'B_word_both_split', 'C_word_both_single', 'D_word_filled', 'E_word_broken', 'G_acroform_arrival', 'H_scan_with_textboxes'].map((n) => `test/fixtures/${n}.pdf`);
await page.setInputFiles('#inPdf', pdfs);
await page.waitForTimeout(500);
await page.screenshot({ path: 'test/shots/1_loaded.png', fullPage: true });
await page.click('#btnProcess');
await page.waitForFunction(() => !document.querySelector('#btnProcess').disabled && window.__tool.entries.every((e) => e.result && e.result.status !== 'busy'), null, { timeout: 120000 });
await page.waitForTimeout(300);
await page.screenshot({ path: 'test/shots/2_processed.png', fullPage: true });
const summary = await page.evaluate(() => window.__tool.entries.map((e) => [e.record.lastName, e.record.requestType, e.result.status, e.result.phase, e.result.reasons.length, e.result.warnings.length]));
console.log(JSON.stringify(summary));
// open review of the first entry
await page.click('#entries tbody tr:nth-child(1) button:has-text("Review")');
await page.waitForTimeout(1500);
await page.screenshot({ path: 'test/shots/3_review.png' });
await page.click('dialog button:has-text("Checked")');
await page.waitForTimeout(800);
await page.screenshot({ path: 'test/shots/3b_review_next.png' });
if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
await page.keyboard.press("Escape"); await page.waitForTimeout(200);
await page.waitForTimeout(200);
// download zip
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnZip')]);
await dl.saveAs('test/out/ui_download.zip');
console.log('zip', fs.statSync('test/out/ui_download.zip').size);
console.log('errors', errors);
await browser.close();
