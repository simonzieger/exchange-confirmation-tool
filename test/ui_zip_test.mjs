// "Download all" from Confluence: one ZIP with the files of this batch and of all older requests
import fs from 'fs';
import { zipSync } from 'fflate';
import { open, base } from './ui_lib.mjs';
const src = fs.readFileSync('test/ui_auto_test.mjs', 'utf8'); const head = src.match(/const H = '([^']+)'/)[1];
const row = (id, last, first, type, dep, pdf, png, status = 'new') => `${id};${last};${first};03712345;S-1;x${id}@example.edu;Example University;Italy;Informatics;Winter semester;2026/27;${type};07.10.2026;${dep};;${pdf};${dep ? '' : 'language'};${dep ? 'exam' : ''};${png};informatics;${status}`;
fs.mkdirSync('test/out/zip', { recursive: true });
fs.writeFileSync('test/out/zip/export.csv', [head + ';Status',
  row(1, 'Rossi', 'Giulia', 'Confirmation of Departure', '20.02.2027', 'Rossi_Giulia.pdf', 'Rossi_Giulia_exams.png'),
  row(2, 'Müller', 'Jörg', 'Confirmation of Arrival', '', 'Müller_Jörg.pdf', ''),
  row(3, 'Weber', 'Lena', 'Confirmation of Arrival', '', 'Weber_Lena.pdf', ''),
  row(4, 'Dubois', 'Camille', 'Confirmation of Arrival', '', '', ''),
  row(5, 'Rossi', 'Marco', 'Confirmation of Arrival', '', 'Rossi_Marco.pdf', '', 'Signed'),
  row(6, 'Kim', 'Min', 'Arrival and departure in one document', '', 'Kim_Min.pdf', '', 'arrivaldone'),
  row(7, 'Silva', 'Ana', 'Arrival and departure in one document', '20.02.2027', 'Silva_Ana.pdf', '', 'arrivaldone'),
  row(8, 'Novak', 'Petr', 'Confirmation of Arrival', '', 'Novak_Petr.pdf', '', 'rejected'),
].join('\n'));
const f = (n) => new Uint8Array(fs.readFileSync(`test/fixtures/${n}`));
const arr = f('A_word_arrival.pdf'); const dep = f('C_word_both_single.pdf');
const files = {
  // older requests first, with the same family names
  'Rossi_Marco.pdf': arr, 'Rossi_Marco_exams.png': f('examlist_rossi.png'), 'Weber_Tom.pdf': arr, 'DeRossi_Giulia.pdf': arr,
  'Rossi_Giulia_exams.png': f('examlist_rossi.png'), 'Rossi_Giulia.pdf': dep,
  ['Müller_Jörg.pdf'.normalize('NFD')]: arr, 'Dubois_Camille.pdf': arr, '__MACOSX/._Rossi_Giulia.pdf': new Uint8Array([1, 2]),
};
for (let i = 0; i < 40; i++) files[`Old_Student${i}.pdf`] = arr;
fs.writeFileSync('test/out/zip/attachments.zip', zipSync(files));
fs.writeFileSync('test/out/zip/broken.zip', 'no zip');

for (const order of [['export.csv', 'attachments.zip'], ['attachments.zip', 'export.csv'], null]) {
  const t = await open(); const { page, expect } = t; const label = order ? order.join(' then ') : 'both together';
  await t.use({ ...base, department: '', autoCheck: false }, '2027-03-01');
  if (order) for (const n of order) { await page.setInputFiles('#inAll', `test/out/zip/${n}`); await page.waitForTimeout(500); } else await page.setInputFiles('#inAll', ['test/out/zip/attachments.zip', 'test/out/zip/export.csv']);
  await t.idle();
  const got = await page.evaluate(() => Object.fromEntries(window.__tool.entries.map((e) => [e.record.lastName, [e.file?.name.normalize('NFC'), e.proof?.name]])));
  expect(got.Rossi[0] === 'Rossi_Giulia.pdf' && got.Rossi[1] === 'Rossi_Giulia_exams.png', `${label}: form and exam list of the right Rossi (${got.Rossi})`);
  expect(got['Müller'][0] === 'Müller_Jörg.pdf', `${label}: name with umlauts`);
  expect(!got.Weber[0], `${label}: Weber_Tom.pdf is not taken for Lena Weber (${got.Weber[0]})`);
  expect(got.Dubois[0] === 'Dubois_Camille.pdf', `${label}: no file name in the export, matched by the name`);
  expect(Object.keys(got).join() === 'Rossi,Müller,Weber,Dubois,Silva' && (await page.locator('#list').innerText()).includes('2 entries already signed'), `${label}: signed and sent back entries are not filled in again (${Object.keys(got)})`);
  if (!order) {
    expect(await page.locator('.row.k-loose').count() === 0 && (await page.locator('.ghead:has-text("Files without an entry")').innerText()).includes('44'), 'older files are in a closed group');
    await page.click('.row:has-text("Lena")'); await page.waitForTimeout(300);
    const s = await page.locator('main .rowbtn').allInnerTexts();
    expect(s.length === 1 && s[0].includes('Weber_Tom'), `only similar names are offered (${s})`); await t.shot('zip_missing');
    await page.setInputFiles('#inAll', 'test/out/zip/broken.zip'); await page.waitForTimeout(300);
    expect((await page.locator('.toast').innerText()).includes('cannot be read'), 'a broken ZIP gives a message');
    await t.end();
  } else await t.browser.close();
}
