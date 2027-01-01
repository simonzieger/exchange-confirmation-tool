// The way people work: set up, drop in any order, keys, send back, undo, signer, practice
import fs from 'fs';
import { open, base } from './ui_lib.mjs';
const t = await open(); const { page, expect } = t;
expect(await page.locator('#start h1').innerText() === 'Set up this computer', 'first start: set up');
fs.writeFileSync('test/out/flow-settings.json', JSON.stringify(base));
// settings file through the same drop input as everything else
await page.setInputFiles('#inAll', 'test/out/flow-settings.json'); await page.waitForTimeout(300);
expect(await page.locator('#dzAll').count() === 1, 'settings file imported, ready for files');
await page.evaluate(() => { window.__tool.date = '2026-12-10'; });
// PDFs first, export later
await page.setInputFiles('#inAll', ['A_word_arrival', 'B_word_both_split', 'D_word_filled', 'E_word_broken', 'G_acroform_arrival'].map((n) => `test/fixtures/${n}.pdf`));
await page.waitForTimeout(300);
expect((await page.locator('#list').innerText()).includes('Files without an entry'), 'PDFs without the export are listed');
await page.setInputFiles('#inAll', 'test/fixtures/export.csv');
await t.idle();
expect(await page.evaluate(() => window.__tool.entries.filter((e) => e.file).length) === 5, 'PDFs dropped before the export are matched after it');
const names = () => page.locator('#docbar h2').innerText();
const start = (await t.cats()); const toReview = Object.values(start).filter((x) => x === 'review').length;
// keys
const first = await names();
await page.keyboard.press('ArrowDown'); await page.waitForTimeout(500);
expect(await names() !== first, 'arrow down: next form');
await page.keyboard.press('ArrowUp'); await page.waitForTimeout(100);
await page.keyboard.press('Enter');
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === 0, 'Enter directly after a change of the form does nothing');
await page.waitForTimeout(700); await page.keyboard.press('Enter'); await page.waitForTimeout(700);
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === 1 && await names() !== first, 'Enter: approved, next form open');
await page.keyboard.press('Control+z'); await page.waitForTimeout(700);
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === 0 && await names() === first, 'Ctrl+Z takes the approval back');
await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(500);
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === 1, 'Ctrl+Shift+Z approves again');
await page.keyboard.press('Control+z'); await page.waitForTimeout(700);
// send back with a reason
await page.click('#insp button:has-text("Send back")');
await page.click('dialog .dfoot .primary');
expect((await page.locator('dialog .err').innerText()).includes('at least one'), 'send back needs a reason');
await page.click('dialog .rowbtn >> nth=0'); await page.click('dialog .dfoot .primary'); await page.waitForTimeout(400);
expect(Object.values(await t.cats()).filter((x) => x === 'rejected').length === 2, 'form goes back to the student');
await page.click(`.row:has-text("${first}")`); await page.waitForTimeout(400);
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#insp button:has-text("Create email draft")')]);
await dl.saveAs('test/out/flow.eml');
const eml = fs.readFileSync('test/out/flow.eml', 'utf8'); const body = Buffer.from(eml.split('\r\n\r\n')[2].split('--')[0], 'base64').toString();
expect(/no anchor/.test(body) && !/application\/pdf/.test(eml), 'the email has the reason and no PDF');
await page.click('#insp button:has-text("Undo send back")'); await page.waitForTimeout(700);
// approve the rest
for (let i = 0; i < toReview + 1; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(900); }
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === toReview, `all ${toReview} forms approved with Enter`);
expect((await page.locator('#pages').innerText()).includes('All reviewed'), 'summary when nothing is left');
for (let i = 0; i < 3; i++) { await page.keyboard.press('Control+z'); await page.waitForTimeout(150); }
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === toReview - 3, 'undo works several times');
await page.click('#btnMenu'); const mt = await page.locator('.menu').innerText();
expect(/Undo Approve \S+/.test(mt) && /Redo Approve \S+/.test(mt), 'the menu names what undo and redo do'); await page.keyboard.press('Escape');
for (let i = 0; i < 3; i++) { await page.keyboard.press('Control+y'); await page.waitForTimeout(150); }
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === toReview, 'redo brings all three back');
await t.shot('flow_done');
// a change of the signer asks first
await page.click('#btnSigner'); await page.click('.pop .rowbtn >> nth=1'); await page.waitForTimeout(200);
expect((await page.locator('dialog.alert').innerText()).includes('again'), 'change of the signer asks before approvals are lost');
await page.click('dialog.alert button:has-text("Cancel")'); await page.waitForTimeout(200);
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === toReview, 'cancel keeps the approvals');
// settings that are not on the forms keep the approvals
await page.keyboard.press('Control+,'); await page.click('.setnav button:has-text("Emails")'); await page.fill('.setbody textarea', 'Team'); await page.click('dialog .dfoot .primary'); await page.waitForTimeout(300);
expect(Object.values(await t.cats()).filter((x) => x === 'approved').length === toReview, 'a new email signature keeps the approvals');
expect((await t.save('test/out/flow.zip')) > 10000, 'ZIP download');
await page.waitForTimeout(200);
expect((await page.locator('#pages').innerText()).includes('Saved'), 'the tool says where the file is and what comes next');
// delete and undo, search
const n = await page.evaluate(() => window.__tool.entries.length);
await page.click('.row >> nth=0'); await page.waitForTimeout(300); await page.click('#btnMore'); await page.click('.menu button:has-text("Delete entry")');
expect(await page.evaluate(() => window.__tool.entries.length) === n - 1, 'delete entry');
await page.click('.toast button'); expect(await page.evaluate(() => window.__tool.entries.length) === n, 'undo brings it back');
await page.fill('#search', 'garc'); expect(await page.locator('.row').count() === 1, 'search finds one entry');
await page.fill('#search', '');
// add a missing PDF to one entry
await page.click('.row.k-missing >> nth=0');
const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('.ask .dz')]);
await fc.setFiles('test/fixtures/H_scan_with_textboxes.pdf'); await t.idle();
expect(await page.evaluate(() => !!window.__tool.selected.result), 'a PDF added to an entry is filled in at once');
// drag an unmatched file from the list to an entry
await page.setInputFiles('#inAll', 'test/fixtures/F_word_empty.pdf'); await t.idle();
const miss = await page.evaluate(() => window.__tool.entries.filter((e) => !e.file).length);
await page.dragAndDrop('.row.k-loose >> nth=0', '.row.k-missing >> nth=0'); await t.idle();
expect(await page.evaluate(() => window.__tool.entries.filter((e) => !e.file).length) === miss - 1, 'a file dragged to an entry belongs to it');
await page.keyboard.press('Control+z'); await page.waitForTimeout(400);
expect(await page.locator('.row.k-loose').count() === 1, 'undo takes the file back');
await page.click('.row.k-approved >> nth=0', { button: 'right' });
expect(await page.locator('.menu button:has-text("Edit data")').count() === 1, 'right click opens the menu of the entry'); await page.keyboard.press('Escape');
// practice mode keeps the real work
await page.click('#btnMenu'); await page.click('.menu button:has-text("Remove all")'); await page.waitForTimeout(300);
expect(await page.locator('dialog.alert').count() === 0 && await page.locator('#dzAll').count() === 1, 'remove all: no question, because it can be undone');
await page.click('.toast button'); await page.waitForTimeout(400);
expect(await page.evaluate(() => window.__tool.entries.length) === n, 'undo brings all entries back');
await page.click('#btnMenu'); await page.click('.menu button:has-text("Remove all")'); await page.waitForTimeout(200);
const real = await page.evaluate(() => JSON.stringify(window.__tool.settings));
await page.click('#btnPractice'); await t.idle();
expect(await page.evaluate(() => window.__tool.practice && window.__tool.entries.length === 8), 'practice with 8 sample entries');
await t.shot('flow_practice');
await page.click('#btnEndPractice'); await page.waitForTimeout(200);
expect(await page.evaluate(() => JSON.stringify(window.__tool.settings)) === real && await page.locator('#dzAll').count() === 1, 'after practice the own settings are back');
// slow clicks while the tool works in the background must not get lost
await page.click('#btnPractice'); await page.waitForSelector('.row.k-approved');
let hits = 0; const N = 6;
for (let i = 0; i < N && !(await page.evaluate(() => window.__tool.idle)); i++) {
  const row = page.locator('.row').nth(i % 2 ? 0 : 4); const want = await row.locator('.nm').innerText(); let b = null; while (!b) b = await row.boundingBox(); // the list may be drawn again at this moment
  await page.mouse.move(b.x + 60, b.y + 20); await page.mouse.down(); await page.waitForTimeout(220); await page.mouse.up(); await page.waitForTimeout(60);
  const cur = await page.evaluate(() => { const s = window.__tool.selected; return s ? `${s.record.firstName} ${s.record.lastName}` : ''; });
  if (cur === want) hits++; else { hits = -99; console.log('   missed', want, 'got', cur); }
}
expect(hits >= 3, `slow clicks during the background work are not lost (${hits})`);
await page.click('#btnEndPractice'); await page.waitForTimeout(200);
await page.reload(); await page.waitForSelector('#start h1');
expect(await page.evaluate(() => window.__tool.settings.hostUni) === 'Example Host University', 'settings survive a reload');
// click an entry, then only Return: every press approves the next one
{
  const t2 = await open(); const p2 = t2.page;
  await p2.click('#btnPractice'); await t2.idle();
  const n = () => p2.locator('.row.k-review').count(); const before = await n();
  await p2.click('.row.k-review >> nth=0'); await p2.waitForTimeout(900);
  for (let i = 0; i < before; i++) { await p2.keyboard.press('Enter'); await p2.waitForTimeout(900); }
  t.expect(before >= 2 && await n() === 0, `after a click, ${before} times Return approves ${before} forms (${await n()} left)`);
  await p2.keyboard.press('Enter'); await p2.waitForTimeout(300);
  t.expect((await p2.locator('#main').innerText()).includes('All reviewed'), 'one more Return does not open an old entry');
  await p2.keyboard.press('Control+z'); await p2.waitForTimeout(900);
  t.expect(await n() === 1, 'Ctrl+Z still takes the last approval back');
  await t2.browser.close();
}
await t.end();
