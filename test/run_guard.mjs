// checks for the go-live guards: earlier arrival signature, ID-like list values
import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, selfCheckCode } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes);
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2027-02-16' };
const settings = { hostUni: 'Example Host University', place: 'Example City', profiles: [{ name: 'N', position: 'P' }], activeProfile: 0, ownerPassword: 'x',
  stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), stampWidthMm: 40 };
const base = { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'Politecnico di Milano', requestType: 'both', arrival: '2026-10-07', departure: '2027-02-15' };
const B = new Uint8Array(fs.readFileSync('test/fixtures/B_word_both_split.pdf'));
const A = new Uint8Array(fs.readFileSync('test/fixtures/A_word_arrival.pdf'));
const SEM = { ...settings, erasmus: 'D EX01', winterStart: '10-01', summerStart: '04-01' };
const EX = { ...settings, requireExamProof: true };
const SC = { ...settings, erasmus: 'D EX01', requireSelfCheckCode: true };
const cases = [
  ['both, original PDF again, status depsubmitted', B, { ...base, status: 'depsubmitted' }, 'rejected'],
  ['both, original PDF again, signed PDF in entry', B, { ...base, signedPdf: 'Rossi_Giulia_Arrival_signed.pdf' }, 'rejected'],
  ['both, first time, departure already past', B, { ...base }, 'ok'],
  ['arrival before winter semester start', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', arrival: '2026-09-20', semester: 'Winter semester', acadYear: '2026/27' }, 'rejected', SEM],
  ['arrival on winter semester start', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', arrival: '2026-10-01', semester: 'Winter semester', acadYear: '2026/27' }, 'ok', SEM],
  ['arrival before summer semester start', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-07-31', departure: '', arrival: '2027-03-20', semester: 'Summer semester', acadYear: '2026/27' }, 'rejected', { ...SEM }, '2027-04-10'],
  ['academic year uses winter start', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-07-31', arrival: '2026-09-30', semester: 'Academic year', acadYear: '2026/27' }, 'rejected', SEM],
  ['departure without exam list', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', screenshot: '' }, 'rejected', EX],
  ['departure with exam list', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', screenshot: 'exam.png' }, 'ok', EX],
  ['both, arrival part only, no exam list needed', B, { ...base, departure: '', screenshot: '' }, 'ok', EX, '2026-12-10'],
  ['both, full, without exam list', B, { ...base, screenshot: '' }, 'rejected', EX],
  ['arrival only, no exam list needed', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', screenshot: '' }, 'ok', { ...EX, erasmus: 'D EX01' }],
  ['summer: departure after 30.09. rejected', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2026-04-07', departure: '2026-10-01', semester: 'Summer semester', acadYear: '2025/26' }, 'rejected', { ...SEM }, '2026-12-10'],
  ['summer: departure on 30.09. ok', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2026-04-07', departure: '2026-09-30', semester: 'Summer semester', acadYear: '2025/26' }, 'ok', { ...SEM }, '2026-12-10'],
  ['winter: departure after 31.03. rejected', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2025-10-07', departure: '2026-04-01', semester: 'Winter semester', acadYear: '2025/26' }, 'rejected', { ...SEM }, '2026-12-10'],
  ['winter: departure on 31.03. ok', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2025-10-07', departure: '2026-03-31', semester: 'Winter semester', acadYear: '2025/26' }, 'ok', { ...SEM }, '2026-12-10'],
  ['academic year: departure in July ok', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2025-10-07', departure: '2026-07-20', semester: 'Academic year', acadYear: '2025/26' }, 'ok', { ...SEM }, '2026-12-10'],
  ['academic year: departure on 30.09. ok', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2025-10-07', departure: '2026-09-30', semester: 'Academic year', acadYear: '2025/26' }, 'ok', { ...SEM }, '2026-12-10'],
  ['academic year: departure after 30.09. rejected', new Uint8Array(fs.readFileSync('test/fixtures/C_word_both_single.pdf')), { ...base, requestType: 'departure', arrival: '2025-10-07', departure: '2026-10-01', semester: 'Academic year', acadYear: '2025/26' }, 'rejected', { ...SEM }, '2026-12-10'],
  ['winter: arrival after 31.03. rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2026-06-01', departure: '', arrival: '2026-04-15', semester: 'Winter semester', acadYear: '2025/26' }, 'rejected', { ...SEM, erasmus: 'D EX01' }, '2026-12-10'],
  ['signature required, no certificate -> error', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '' }, 'error', { ...settings, requireSignature: true }],
  ['no anchors, escape hatch ticked -> by hand', new Uint8Array(fs.readFileSync('test/fixtures/F_word_empty.pdf')), { ...base, requestType: 'arrival', noAnchors: 'true', noAnchorsReason: 'PDF is protected' }, 'manual'],
  ['no anchors, escape hatch not ticked -> rejected', new Uint8Array(fs.readFileSync('test/fixtures/F_word_empty.pdf')), { ...base, requestType: 'arrival', noAnchors: 'false' }, 'rejected'],
  ['anchors found although escape hatch ticked -> processed', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', noAnchors: 'true' }, 'ok', { ...settings, erasmus: 'D EX01' }],
  ['code required, missing -> rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '' }, 'rejected', { ...SC }],
  ['code required, wrong -> rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', selfCheckCode: 'SC-AAAA-BBBB' }, 'rejected', { ...SC }],
  ['code required, from other request type -> rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', selfCheckCode: selfCheckCode(A, 'departure') }, 'rejected', { ...SC }],
  ['code required, correct -> ok', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', selfCheckCode: selfCheckCode(A, 'arrival') }, 'ok', { ...SC }],
  ['code required, typed sloppily -> ok', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', selfCheckCode: ' ' + selfCheckCode(A, 'arrival').toLowerCase().replace(/-/g, ' ') }, 'ok', { ...SC }],
  ['code required, but no anchors possible -> by hand', new Uint8Array(fs.readFileSync('test/fixtures/F_word_empty.pdf')), { ...base, requestType: 'arrival', noAnchors: 'true', noAnchorsReason: 'protected' }, 'manual', { ...SC }],
  ['file names required: "scan.pdf" -> rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', fileName: 'scan.pdf' }, 'rejected', { ...settings, erasmus: 'D EX01', requireFileNames: true }],
  ['file names required: "Rossi_Giulia.pdf" -> ok', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', fileName: 'Rossi_Giulia.pdf' }, 'ok', { ...settings, erasmus: 'D EX01', requireFileNames: true }],
  ['file names required: screenshot "IMG 1234.png" -> rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', fileName: 'Rossi_Giulia.pdf', screenshot: 'IMG 1234.png' }, 'rejected', { ...settings, erasmus: 'D EX01', requireFileNames: true }],
  ['file names required: screenshot named like the form -> rejected', A, { ...base, requestType: 'arrival', homeId: 'X', expDeparture: '2027-02-15', departure: '', fileName: 'Rossi_Giulia.pdf', screenshot: 'Rossi_Giulia.pdf' }, 'rejected', { ...settings, erasmus: 'D EX01', requireFileNames: true }],
  ['arrival, home uni as ID', A, { ...base, requestType: 'arrival', homeUni: '4711', homeId: 'X', expDeparture: '2027-02-15' }, 'error'],
];
let fail = 0;
for (const [name, bytes, rec, want, st, today] of cases) {
  const r = await processDocument(bytes, rec, st || settings, today ? { ...env, today } : env);
  const ok = r.status === want || (want === 'ok' && r.status === 'warning');
  if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', name, '->', r.status, [...r.reasons, ...r.staffErrors].join(' | ').slice(0, 110));
}
process.exit(fail ? 1 : 0);
