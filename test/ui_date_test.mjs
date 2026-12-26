// The date of signature when the tab stays open overnight
import { open, base } from './ui_lib.mjs';
const t = await open(); const { page, expect } = t;
const at = (iso) => page.clock.setFixedTime(new Date(iso));
const comeBack = async () => { await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForTimeout(200); };
const sub = () => page.locator('#signerSub').innerText();

await at('2026-10-12T16:00:00'); await page.reload(); await page.waitForSelector('#start h1');
await t.use(base);
await at('2026-10-13T08:00:00'); await comeBack();
await page.setInputFiles('#filePick', ['test/fixtures/export.csv', 'test/fixtures/A_word_arrival.pdf']).catch(async () => page.setInputFiles('input[type=file]', ['test/fixtures/export.csv', 'test/fixtures/A_word_arrival.pdf']));
await t.idle();
expect(/^Today, 13\.10\.2026/.test(await sub()), `without filled forms the date moves on by itself (${await sub()})`);

await at('2026-10-14T08:00:00'); await comeBack();
expect(/^Dated 13\.10\.2026/.test(await sub()), `filled forms keep their date (${await sub()})`);
const note = page.locator('.toast');
expect((await note.innerText()).includes('dated 13.10.2026'), `the tool says so (${(await note.innerText()).replace(/\n/g, ' ')})`);
await note.locator('button').click(); await page.waitForTimeout(300);
if (await page.locator('[role=alertdialog]').count()) await page.locator('[role=alertdialog] button').last().click();
await t.idle();
expect(/^Today, 14\.10\.2026/.test(await sub()), `"Use today" fills the forms in again (${await sub()})`);

const type = async (digits) => { await page.click('#btnSigner'); await page.click('#procDate', { position: { x: 8, y: 8 } }); await page.keyboard.type(digits, { delay: 60 }); };
await type('10202026');
expect(await page.locator('#procDate').count() === 1, 'the popover stays open while somebody types a date');
await page.keyboard.press('Escape'); await page.waitForTimeout(200);
expect(/14\.10\.2026/.test(await sub()), `Escape keeps the old date (${await sub()})`);
await type('10202026'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
if (await page.locator('[role=alertdialog]').count()) await page.locator('[role=alertdialog] button').last().click();
await t.idle(); await page.waitForTimeout(300);
expect(/^Dated 20\.10\.2026/.test(await sub()), `Return takes the typed date (${await sub()})`);
await at('2026-10-15T08:00:00'); await comeBack();
expect(/^Dated 20\.10\.2026/.test(await sub()), `a date chosen by hand stays (${await sub()})`);
expect(!(await note.count()) || !(await note.innerText()).includes('dated'), 'no reminder for a date chosen by hand');
await t.end();
