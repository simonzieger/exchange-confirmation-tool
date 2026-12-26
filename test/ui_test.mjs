// All sample forms: filled in without a click, review, export
import { open, base } from './ui_lib.mjs';
const t = await open(); const { page, expect } = t;
await t.shot('0_start');
await t.use({ ...base, activeProfile: 1 }, '2026-12-10');
expect(await page.locator('#start h1').innerText() === 'Drop your files here', 'with settings the start page asks for files');
await page.setInputFiles('#inAll', ['export.csv', 'A_word_arrival.pdf', 'B_word_both_split.pdf', 'C_word_both_single.pdf', 'D_word_filled.pdf', 'E_word_broken.pdf', 'G_acroform_arrival.pdf', 'H_scan_with_textboxes.pdf'].map((n) => `test/fixtures/${n}`));
await t.idle();
console.log(JSON.stringify(await page.evaluate(() => window.__tool.entries.map((e) => [e.record.lastName, e.record.requestType, e.result && e.result.status, e.result && e.result.phase]))));
expect(await page.evaluate(() => window.__tool.entries.every((e) => e.result && e.result.status !== 'busy')), 'every form is processed without a click');
expect(await page.locator('.row.on').count() === 1, 'the first form to review is open');
expect(await page.locator('#pages .sheet canvas').count() >= 1 && await page.locator('#pages .mark').count() > 3, 'the filled form is visible with marks');
await t.shot('1_review');
// pointer on a value highlights the place on the form
await page.hover('.kv .link >> nth=0');
expect(await page.locator('.mark.hot').count() >= 1, 'a value highlights its place on the form');
await page.click('.seg button:has-text("Original")'); await page.waitForTimeout(500);
expect(await page.locator('#pages .mark').count() === 0, 'the original has no marks');
await page.click('#btnApprove'); await page.waitForTimeout(400);
expect((await t.save('test/out/ui_download.zip')) > 10000, 'ZIP download');
await t.end();
