import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument, readCertificate, checkSignatureIntegrity } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf');
const mf = fontkit.create(fontBytes);
const p12 = new Uint8Array(fs.readFileSync('test/cert/test.p12'));
const info = readCertificate(p12, 'test123'); console.log('cert', info.name, info.issuer, info.notAfter.toISOString().slice(0,10), 'selfSigned', info.selfSigned);
try { readCertificate(p12, 'wrong'); } catch (e) { console.log('wrong pw ->', e.message); }
const signer = { p12, passphrase: 'test123', info };
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2026-12-10', signer };
const settings = { hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', place: 'Example City', contact: 'incoming@example.edu', faculty: 'x', address: 'Example Street 1', 
  profiles: [{ name: 'Max Mustermann', position: 'Coordinator', pp: true }], activeProfile: 0, stampWidthMm: 40, lock: true, ownerPassword: '',
  stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64') };
const base = { firstName: 'Giulia', lastName: 'Rossi', homeUni: 'Politecnico di Milano', homeId: 'X1' };
const out = 'test/out/sign'; fs.mkdirSync(out, { recursive: true });
const run = async (name, file, rec, e = env) => {
  const r = await processDocument(new Uint8Array(fs.readFileSync(file)), rec, settings, e);
  console.log(name, r.status, r.phase, 'signed', !!r.signed, r.reasons, r.warnings, r.staffErrors);
  if (r.output) fs.writeFileSync(`${out}/${name}.pdf`, r.output);
  return r;
};
await run('A_signed', 'test/fixtures/A_word_arrival.pdf', { ...base, requestType: 'arrival', arrival: '2026-10-07', expDeparture: '2027-02-15' });
await run('G_signed', 'test/fixtures/G_acroform_arrival.pdf', { ...base, studentId: '1', country: 'Italy', requestType: 'arrival', arrival: '2026-10-07' });
const p1 = await run('B_phase1', 'test/fixtures/B_word_both_split.pdf', { ...base, requestType: 'both', arrival: '2026-10-07', departure: '2027-02-15' });
console.log('integrity phase1', await checkSignatureIntegrity(p1.output));
const env2 = { ...env, today: '2027-02-16' };
await run('B_phase2', `${out}/B_phase1.pdf`, { ...base, requestType: 'departure', arrival: '2026-10-07', departure: '2027-02-15' }, env2);
// tamper: change one byte inside the signed range
const t = new Uint8Array(fs.readFileSync(`${out}/B_phase1.pdf`)); const idx = t.indexOf(0x50, 2000); t[idx] = 0x51; fs.writeFileSync(`${out}/B_tampered.pdf`, t);
await run('B_tampered_phase2', `${out}/B_tampered.pdf`, { ...base, requestType: 'departure', arrival: '2026-10-07', departure: '2027-02-15' }, env2);
