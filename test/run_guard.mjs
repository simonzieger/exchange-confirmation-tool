// checks for the go-live guards: earlier arrival signature, ID-like list values
import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf'); const mf = fontkit.create(fontBytes);
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2027-02-16' };
const settings = { hostUni: 'Example Host University', place: 'Example City', profiles: [{ name: 'N', position: 'P' }], activeProfile: 0, ownerPassword: 'x',
  stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), stampWidthMm: 40 };
const base = { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'Politecnico di Milano', requestType: 'both', arrival: '2026-10-07', departure: '2027-02-15' };
const B = new Uint8Array(fs.readFileSync('test/fixtures/B_word_both_split.pdf'));
const A = new Uint8Array(fs.readFileSync('test/fixtures/A_word_arrival.pdf'));
const cases = [
  ['both, original PDF again, status depsubmitted', B, { ...base, status: 'depsubmitted' }, 'rejected'],
  ['both, original PDF again, signed PDF in entry', B, { ...base, signedPdf: 'Rossi_Giulia_Arrival_signed.pdf' }, 'rejected'],
  ['both, first time, departure already past', B, { ...base }, 'ok'],
  ['arrival, home uni as ID', A, { ...base, requestType: 'arrival', homeUni: '4711', homeId: 'X', expDeparture: '2027-02-15' }, 'error'],
];
let fail = 0;
for (const [name, bytes, rec, want] of cases) {
  const r = await processDocument(bytes, rec, settings, env);
  const ok = r.status === want || (want === 'ok' && r.status === 'warning');
  if (!ok) fail++;
  console.log(ok ? 'PASS' : 'FAIL', name, '->', r.status, [...r.reasons, ...r.staffErrors].join(' | ').slice(0, 110));
}
process.exit(fail ? 1 : 0);
