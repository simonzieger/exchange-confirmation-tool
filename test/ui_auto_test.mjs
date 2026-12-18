// Automatic check: arrival by first activity, departure by the exam list read with OCR
import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const root = path.resolve('.');
const H = 'ID;Family name / surname;First name(s);Student number at host university;Student ID at home university;Email;Your home university;Country of your home university;Study programme;Duration of stay at host university;Academic Year at host university;Request type;Arrival date at host university;Departure date (last academic activity);Approx. departure date;Form sheet;Type of first academic activity;Type of last academic activity;Exam list screenshot;Department at TUM';
const rows = [
  '201;Żółkiewski-Ğür;Łukasz;03712345;S-99812;l.z@example.edu;Politechnika Warszawska;Poland;Computer Science;Winter semester;2026/27;Confirmation of Arrival;07.10.2026;;28.02.2027;A_word_arrival.pdf;language;;;informatics',
  '202;Dubois;Camille;03722222;;c.dubois@example.edu;Sorbonne Université;France;Informatics;Winter semester;2026/27;Confirmation of Departure;05.10.2026;05.02.2027;;C_word_both_single.pdf;;exam;examlist_dubois.png;Informatics',
  '203;Rossi;Giulia;03711111;;g.rossi@example.edu;Politecnico di Milano;Italy;Informatics;Winter semester;2026/27;Confirmation of Departure;07.10.2026;20.02.2027;;C_copy_rossi.pdf;;exam;examlist_rossi.png;informatics',
  '204;Bianchi;Marco;03733333;;m.bianchi@example.edu;Politecnico di Torino;Italy;Mathematics;Winter semester;2026/27;Confirmation of Arrival;07.10.2026;;;Bianchi_Marco.pdf;language;;;mathematics',
];
fs.mkdirSync('test/out/auto', { recursive: true });
fs.writeFileSync('test/out/auto/export.csv', [H, ...rows].join('\n'));
fs.copyFileSync('test/fixtures/C_word_both_single.pdf', 'test/out/auto/C_copy_rossi.pdf');

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.goto('file://' + root + '/dist/confirmation-tool.html');
await page.waitForTimeout(800);
await page.keyboard.press('Escape');
const stamp = 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64');
await page.evaluate((stampUrl) => {
  window.__tool.settings = { ...window.__tool.settings, hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', faculty: 'Faculty of Informatics', contact: 'incoming@example.edu', place: 'Example City', stampDataUrl: stampUrl, ownerPassword: 'pw', address: 'Example Street 1',
    profiles: [{ label: 'R', name: 'Responsible Person', position: 'Exchange Coordinator', pp: false }], activeProfile: 0, autoCheck: true, requireExamProof: true, emlDrafts: true, department: 'informatics' };
}, stamp);
await page.fill('#procDate', '2027-03-01');
await page.dispatchEvent('#procDate', 'change');
await page.setInputFiles('#inCsv', 'test/out/auto/export.csv');
await page.waitForTimeout(300);
await page.setInputFiles('#inPdf', ['test/fixtures/A_word_arrival.pdf', 'test/fixtures/C_word_both_single.pdf', 'test/out/auto/C_copy_rossi.pdf', 'test/fixtures/examlist_dubois.png', 'test/fixtures/examlist_rossi.png']);
await page.waitForTimeout(500);
const t0 = Date.now();
await page.click('#btnProcess');
await page.waitForFunction(() => !document.querySelector('#btnProcess').disabled && window.__tool.entries.every((e) => e.result && e.result.status !== 'busy' && !e.result.busyNote), null, { timeout: 180000 });
console.log('seconds', ((Date.now() - t0) / 1000).toFixed(1));
const got = await page.evaluate(() => window.__tool.entries.map((e) => ({ n: e.record.lastName, st: e.result.status, auto: !!e.autoChecked, exam: e.exam ? { v: e.exam.verified, last: e.exam.lastExam, name: e.exam.nameFound, notes: e.exam.notes } : null, missing: e.auto ? e.auto.missing : null, reasons: e.result.reasons, warnings: e.result.warnings })));
console.log(JSON.stringify(got, null, 1));
let fail = 0;
const expect = (cond, msg) => { if (!cond) fail++; console.log(cond ? 'PASS' : 'FAIL', msg); };
expect(got.length === 3 && (await page.locator('#summary').innerText()).includes('1 of other departments hidden'), 'department filter: mathematics entry hidden for the Informatics team');
expect(got[0].auto, 'arrival with a first activity from the list: checked automatically');
expect(got[1].auto && got[1].exam.last === '2027-02-05', 'departure, exam list fits: checked automatically');
expect(!got[2].auto && got[2].exam && got[2].exam.last === '2027-02-15' && /should be the same/.test(got[2].missing.join(' ')), 'departure, exam list does not fit: check by hand with note');
await page.screenshot({ path: 'test/shots/auto_table.png', fullPage: true });
await page.click('#entries tbody tr:nth-child(3) button:has-text("Review")');
await page.waitForTimeout(1500);
await page.screenshot({ path: 'test/shots/auto_review.png' });
await page.keyboard.press('Escape');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnZip')]);
await dl.saveAs('test/out/auto/auto.zip');
console.log('errors', errors);
await browser.close();
process.exit(fail || errors.length ? 1 : 0);
