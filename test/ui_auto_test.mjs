// Automatic check: arrival by first activity, departure by the exam list read with OCR
import fs from 'fs';
import { open, base } from './ui_lib.mjs';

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

const t = await open(); const { page, expect } = t;
await t.use({ ...base, ownerPassword: 'pw', activeProfile: 0, autoCheck: true, requireExamProof: true, emlDrafts: true, department: 'informatics' }, '2027-03-01');
const t0 = Date.now();
await page.setInputFiles('#inAll', ['test/out/auto/export.csv', 'test/fixtures/A_word_arrival.pdf', 'test/fixtures/C_word_both_single.pdf', 'test/out/auto/C_copy_rossi.pdf', 'test/fixtures/examlist_dubois.png', 'test/fixtures/examlist_rossi.png']);
await t.idle();
console.log('seconds', ((Date.now() - t0) / 1000).toFixed(1));
const got = await page.evaluate(() => window.__tool.entries.map((e) => ({ n: e.record.lastName, st: e.result.status, auto: !!e.autoChecked, exam: e.exam ? { v: e.exam.verified, last: e.exam.lastExam, name: e.exam.nameFound, notes: e.exam.notes } : null, missing: e.auto ? e.auto.missing : null, reasons: e.result.reasons, warnings: e.result.warnings })));
console.log(JSON.stringify(got, null, 1));
expect(got.length === 3 && (await page.locator('#list').innerText()).includes('1 entry of other departments hidden'), 'department filter: mathematics entry hidden for the Informatics team');
expect(got[0].auto, 'arrival with a first activity from the list: approved automatically');
expect(got[1].auto && got[1].exam.last === '2027-02-05', 'departure, exam list fits: approved automatically');
expect(!got[2].auto && got[2].exam && got[2].exam.last === '2027-02-15' && /should be the same/.test(got[2].missing.join(' ')), 'departure, exam list does not fit: a person must look');
expect(await page.evaluate(() => window.__tool.selected.record.lastName) === 'Rossi', 'only this form is open for review');
await page.click('.seg button:has-text("Exam list")'); await page.waitForTimeout(300);
expect(await page.locator('#pages .sheetimg').count() === 1, 'the exam list is shown in the large pane');
await t.shot('auto_review');
await t.save('test/out/auto/auto.zip');
await t.end();
