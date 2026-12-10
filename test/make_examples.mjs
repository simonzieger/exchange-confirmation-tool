import fs from 'fs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import fontkit from '@cantoo/fontkit';
import { processDocument } from '../src/core.js';
const fontBytes = fs.readFileSync('fonts/LiberationSans-Regular.ttf');
const mf = fontkit.create(fontBytes);
const env = { pdfjsLib, fontkit, fontBytes, measure: (s) => mf.layout(s).advanceWidth, today: '2026-10-09' };
const settings = { hostUni: 'Example Host University', erasmus: 'D EXAMPLE01', faculty: 'Faculty of Informatics',
  address: 'Example address', contact: 'incoming@example.edu', place: 'Example City', profiles: [{ name: 'Name of coordinator', position: 'Exchange Coordinator', pp: false }],
  activeProfile: 0, stampDataUrl: 'data:image/png;base64,' + fs.readFileSync('test/fixtures/sample_stamp.png').toString('base64'), stampWidthMm: 40, ownerPassword: 'example', lock: true };
const rec = { firstName: 'Alex', lastName: 'Example', homeId: 'EX-12345', homeUni: 'Example University', requestType: 'arrival', arrival: '2026-10-07', expDeparture: '2027-02-15' };
const r = await processDocument(new Uint8Array(fs.readFileSync('test/fixtures/A_word_arrival.pdf')), rec, settings, env);
fs.mkdirSync('examples', { recursive: true });
fs.writeFileSync('examples/Example_4_result_after_processing.pdf', r.output);
fs.copyFileSync('test/fixtures/A_word_arrival.pdf', 'examples/Example_1_arrival_form_with_anchors.pdf');
fs.copyFileSync('test/fixtures/B_word_both_split.pdf', 'examples/Example_2_arrival_and_departure_parts.pdf');
fs.copyFileSync('test/fixtures/D_word_filled.pdf', 'examples/Example_3_name_already_filled.pdf');
console.log(r.status);
