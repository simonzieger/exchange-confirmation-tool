// New operating flow: one drop for everything, review queue with keys, row menu, undo, filters, search
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const root = path.resolve('.');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
let fail = 0;
const expect = (cond, msg) => { if (!cond) fail++; console.log(cond ? 'PASS' : 'FAIL', msg); };
await page.goto('file://' + root + '/dist/confirmation-tool.html');
await page.waitForTimeout(600);
expect(await page.locator('#setup .ck.todo').count() === 4, 'setup checklist shows 4 open points on first start');
const stamp = 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64');
// import a settings file through the checklist button
const sFile = 'test/out/flow-settings.json';
fs.writeFileSync(sFile, JSON.stringify({ hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', faculty: 'Faculty of Informatics', contact: 'incoming@example.edu', place: 'Example City', address: 'Example Street 1', stampDataUrl: stamp, ownerPassword: 'pw', profiles: [{ label: 'Me', name: 'Responsible Person', position: 'Coordinator', pp: false }] }));
await page.setInputFiles('#setup input[type=file]', sFile);
await page.waitForTimeout(300);
expect(await page.locator('#setup .ck').count() === 0, 'after importing the settings file the checklist is gone');
await page.fill('#procDate', '2026-12-10'); await page.dispatchEvent('#procDate', 'change');
// PDFs first, CSV later: files must still be matched
await page.setInputFiles('#inPdf', ['A_word_arrival', 'B_word_both_split', 'D_word_filled', 'E_word_broken', 'G_acroform_arrival'].map((n) => `test/fixtures/${n}.pdf`));
await page.waitForTimeout(300);
await page.setInputFiles('#inPdf', ['test/fixtures/export.csv']);
await page.waitForTimeout(400);
const matched = await page.evaluate(() => window.__tool.entries.filter((e) => e.file).length);
expect(matched === 5, `PDFs dropped before the CSV are matched after it (${matched})`);
expect((await page.locator('#mapSummary').innerText()).includes('found automatically'), 'column mapping collapsed with a short summary');
await page.click('#btnProcess');
await page.waitForFunction(() => !document.querySelector('#btnProcess').disabled && window.__tool.entries.filter((e) => e.file).every((e) => e.result && e.result.status !== 'busy'), null, { timeout: 120000 });
const toReview = await page.evaluate(() => window.__tool.entries.filter((e) => e.result && ['ok', 'warning'].includes(e.result.status) && e.result.output && !e.checked).length);
expect((await page.locator('#filters button.on').innerText()).startsWith('All'), 'filter "All" active');
await page.click('#filters button:has-text("To review")');
expect(await page.locator('#entries tbody tr').count() === toReview, `filter "To review" shows ${toReview} rows`);
// review queue: Enter marks as checked and opens the next document
await page.click('#entries tbody tr:nth-child(1) button:has-text("Review")');
await page.waitForTimeout(800);
const first = await page.locator('dialog .dlg-head h2').innerText();
await page.keyboard.press('Enter'); await page.waitForTimeout(600);
const second = await page.locator('dialog .dlg-head h2').innerText();
expect(first !== second, `Enter: checked and next (${first} → ${second})`);
await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(400);
for (let i = 0; i < toReview + 2 && await page.locator('dialog[open]').count(); i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(500); }
expect(await page.locator('dialog[open]').count() === 0, 'dialog closes when nothing is left to review');
const checked = await page.evaluate(() => window.__tool.entries.filter((e) => e.checked).length);
expect(checked === toReview, `all reviewed documents are checked (${checked}/${toReview})`);
await page.click('#filters button:has-text("All")');
// row menu: delete and undo
const before = await page.evaluate(() => window.__tool.entries.length);
await page.click('#entries tbody tr:nth-child(1) button[aria-label="More actions"]');
await page.click('.menu button:has-text("Delete entry")');
expect(await page.evaluate(() => window.__tool.entries.length) === before - 1, 'menu: delete entry');
await page.click('.toast button:has-text("Undo")');
expect(await page.evaluate(() => window.__tool.entries.length) === before, 'toast: undo brings the entry back');
// search
await page.fill('#search', 'garc');
await page.waitForTimeout(100);
expect(await page.locator('#entries tbody tr').count() === 1, 'search finds one entry');
await page.fill('#search', '');
await page.screenshot({ path: 'test/shots/flow_table.png', fullPage: true });
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnZip')]);
await dl.saveAs('test/out/flow.zip');
expect(fs.statSync('test/out/flow.zip').size > 10000, 'ZIP download');
console.log('errors', errors);
await browser.close();
process.exit(fail || errors.length ? 1 : 0);
