import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument } from '../src/core.js';

const IN = 'test/fixtures'; const OUT = 'test/out';
fs.mkdirSync(OUT, { recursive: true });
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf');
const mfont = fontkit.create(fontBytes);
const measure = (s) => mfont.layout(s).advanceWidth;
const stamp = 'data:image/png;base64,' + fs.readFileSync(`${IN}/sample_stamp.png`).toString('base64');

const settings = {
  hostUni: 'Example Host University', erasmus: 'D EXAMPLE01',
  faculty: 'Faculty of Informatics',
  address: 'Example Street 1, 12345 Example City', contact: 'incoming@example.edu',
  phone: '', place: 'Example City', profiles: [{ name: 'Responsible Person', position: 'Exchange Coordinator', pp: true }],
  activeProfile: 0, stampDataUrl: stamp, stampWidthMm: 40, ownerPassword: 'test-owner-pw', lock: true, earliestDate: '',
};
const base = { firstName: 'Łukasz', lastName: 'Żółkiewski-Ğür', studentId: '03712345', homeId: 'S-99812', email: 'l.z@example.edu',
  homeUni: 'Politechnika Warszawska (Warsaw University of Technology)', country: 'Poland', programme: 'Computer Science', semester: 'Winter semester', acadYear: '2026/27' };

const cases = [
  ['A_word_arrival.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-07', expDeparture: '2027-02-28' }],
  ['A_word_arrival.pdf', { ...base, requestType: 'arrival', arrival: '2026-12-20', expDeparture: '2027-02-28' }, 'A_future'],
  ['B_word_both_split.pdf', { ...base, requestType: 'both', arrival: '2026-10-07', departure: '2027-02-15' }],
  ['C_word_both_single.pdf', { ...base, requestType: 'both', arrival: '2026-10-07', departure: '2027-02-15' }],
  ['C_word_both_single.pdf', { ...base, requestType: 'departure', arrival: '2026-04-07', departure: '2026-09-15' }, 'C_departure_ok'],
  ['D_word_filled.pdf', { ...base, firstName: 'Jan', lastName: 'Kowalski', requestType: 'arrival', arrival: '2026-10-01' }],
  ['E_word_broken.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-01' }],
  ['F_word_empty.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-01' }],
  ['G_acroform_arrival.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-01' }],
  ['H_scan_with_textboxes.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-01' }],
  ['I_word_checkboxes.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-01' }],
  ['J_acroform_checkboxes.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-01' }],
];

const env = { pdfjsLib, fontkit, fontBytes, measure, today: '2026-12-10' };
for (const [file, rec, label] of cases) {
  const name = label || file.replace('.pdf', '');
  const r = await processDocument(new Uint8Array(fs.readFileSync(`${IN}/${file}`)), rec, settings, env);
  console.log(`\n=== ${name}: ${r.status} (${r.phase}) anchors=${r.anchors.map((a) => a.raw).join(' ')}`);
  for (const x of r.reasons) console.log('  REJECT:', x);
  for (const x of r.staffErrors) console.log('  STAFF :', x);
  for (const x of r.warnings) console.log('  WARN  :', x);
  if (r.output) fs.writeFileSync(`${OUT}/${name}.out.pdf`, r.output);
}

// Phase 2: departure for the split document after the stay
const p1 = fs.readFileSync(`${OUT}/B_word_both_split.out.pdf`);
const env2 = { ...env, today: '2027-02-16' };
const r2 = await processDocument(new Uint8Array(p1), { ...base, requestType: 'departure', arrival: '2026-10-07', departure: '2027-02-15' }, settings, env2);
console.log(`\n=== B_phase2: ${r2.status} (${r2.phase})`, r2.reasons, r2.warnings, r2.staffErrors);
if (r2.output) fs.writeFileSync(`${OUT}/B_phase2.out.pdf`, r2.output);
