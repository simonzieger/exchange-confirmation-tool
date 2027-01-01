// Core logic of the Confirmation Tool. No UI, no network.
// Runs in the browser and in Node (for tests).
import {
  PDFDocument, PDFName, PDFHexString, PDFString, PDFDict, PDFArray, PDFNumber,
  PDFTextField, PDFCheckBox, TextAlignment, rgb, decodePDFRawStream, PDFInvalidObject,
} from '@cantoo/pdf-lib';
import forge from 'node-forge';
import signpdf from '@signpdf/signpdf';
import { P12Signer } from '@signpdf/signer-p12';

export const TOOL_VERSION = '1.3.0';
const META_KEY = 'ConfirmationToolData'; // catalog entry -> stream with JSON
const META_KEY_OLD = 'TUMConfirmationData'; // read only (prototype files)

function readToolData(doc) {
  try {
    const ref = doc.catalog.get(PDFName.of(META_KEY)) || doc.catalog.get(PDFName.of(META_KEY_OLD));
    if (!ref) return null;
    const st = doc.context.lookup(ref);
    return JSON.parse(new TextDecoder().decode(decodePDFRawStream(st).decode()));
  } catch (e) { return null; }
}
function writeToolData(doc, data) {
  const st = doc.context.flateStream(JSON.stringify(data));
  doc.catalog.set(PDFName.of(META_KEY), doc.context.register(st));
}

// ---------------------------------------------------------------------------
// Anchor definitions
// ---------------------------------------------------------------------------
export const ANCHORS = {
  // Student data (web form)
  LASTNAME:     { group: 'Student', label: 'Family name', field: 'lastName' },
  FIRSTNAME:    { group: 'Student', label: 'First name(s)', field: 'firstName' },
  FULLNAME:     { group: 'Student', label: 'Full name (first + family name)', field: '__full' },
  STUDENTID:    { group: 'Student', label: 'Student number at the host university', field: 'studentId' },
  HOMEID:       { group: 'Student', label: 'Student ID at home university', field: 'homeId' },
  EMAIL:        { group: 'Student', label: 'Email address', field: 'email' },
  HOMEUNI:      { group: 'Student', label: 'Home university', field: 'homeUni' },
  COUNTRY:      { group: 'Student', label: 'Country of home university', field: 'country' },
  PROGRAMME:    { group: 'Student', label: 'Study programme', field: 'programme' },
  SEMESTER:     { group: 'Student', label: 'Duration of stay (semester)', field: 'semester' },
  ACADYEAR:     { group: 'Student', label: 'Academic year', field: 'acadYear' },
  // Dates
  ARRIVAL:      { group: 'Dates', label: 'Arrival date (first academic activity)', field: 'arrival', date: true },
  DEPARTURE:    { group: 'Dates', label: 'Departure date (last academic activity)', field: 'departure', date: true },
  EXPDEPARTURE: { group: 'Dates', label: 'Expected departure date (arrival forms only)', field: 'expDeparture', date: true, future: true },
  DATE:         { group: 'Dates', label: 'Date of signature (filled in by the host university)', special: 'today' },
  // Host university data (settings)
  HOSTUNI:      { group: 'Host university', label: 'Host university name', setting: 'hostUni' },
  ERASMUS:      { group: 'Host university', label: 'Erasmus code of the host university', setting: 'erasmus' },
  FACULTY:      { group: 'Host university', label: 'School / department', setting: 'faculty' },
  ADDRESS:      { group: 'Host university', label: 'Address', setting: 'address' },
  CONTACT:      { group: 'Host university', label: 'Contact email', setting: 'contact' },
  PHONE:        { group: 'Host university', label: 'Phone', setting: 'phone' },
  PLACE:        { group: 'Host university', label: 'Place of signature', setting: 'place' },
  SIGNER:       { group: 'Host university', label: 'Name of the signing person', profile: 'name' },
  POSITION:     { group: 'Host university', label: 'Position of the signing person', profile: 'position' },
  STAMP:        { group: 'Host university', label: 'Stamp with signature', special: 'stamp' },
  // Selections on the form (e.g. "studies" or "traineeship")
  X:            { group: 'Checkboxes', label: 'Cross in a checkbox. The student types it at the box that applies; the tool writes an X there.', special: 'cross' },
};

export const ALIASES = {
  NAME: 'FULLNAME', STUDENTNAME: 'FULLNAME', SURNAME: 'LASTNAME', FAMILYNAME: 'LASTNAME',
  GIVENNAME: 'FIRSTNAME', MATRIKEL: 'STUDENTID', MATRICULATION: 'STUDENTID',
  ERASMUSCODE: 'ERASMUS', SIGNATURE: 'STAMP', SIGN: 'STAMP', SIGNDATE: 'DATE', TODAY: 'DATE',
  UNIVERSITY: 'HOMEUNI', HOMEUNIVERSITY: 'HOMEUNI', HOSTUNIVERSITY: 'HOSTUNI', PROGRAM: 'PROGRAMME',
  ARRIVALDATE: 'ARRIVAL', DEPARTUREDATE: 'DEPARTURE', STUDENTNUMBER: 'STUDENTID', MATRICULATIONNUMBER: 'STUDENTID',
  FIRSTNAMES: 'FIRSTNAME', FULLNAMES: 'FULLNAME', CROSS: 'X', CHECK: 'X',
};
const MODIFIERS = ['FILLED', 'ARR', 'DEP'];
const MOD_ALIASES = { ARRIVAL: 'ARR', DEPARTURE: 'DEP' }; // #STAMP:ARRIVAL#
const ANCHOR_RE = /#\s*([A-Za-z]{2,20}|[Xx])\s*((?::\s*[A-Za-z]+\s*)*)#/g;
// two words in one anchor: "#LAST NAME#", "#ARRIVAL_DATE#", "#DATE-ARR#". Only if the words together are a known anchor.
const TWO_WORDS_RE = /#\s*([A-Za-z]{1,20})[ _-]([A-Za-z]{2,12})\s*((?::\s*[A-Za-z]+\s*)*)#/g;
// Chinese, Japanese and Korean keyboards type full-width characters (U+FF01 to U+FF5E). Same length, so positions stay valid.
const halfWidth = (t) => t.replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\ufe5f/g, '#');
const STRAY_RE = /#\s*([A-Za-z]{3,20})(?![A-Za-z\s:]*#)/g;

// Edit distance with swapped neighbours (optimal string alignment)
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Closest word from a list, only if it is clearly one word (no tie).
function closest(word, words, map = (w) => w) {
  if (word.length < 3) return null;
  const limit = word.length >= 7 ? 2 : 1;
  let best = Infinity; let hits = new Set();
  for (const w of words) {
    const dist = editDistance(word, w);
    if (dist < best) { best = dist; hits = new Set([map(w)]); } else if (dist === best) hits.add(map(w));
  }
  return best <= limit && hits.size === 1 ? [...hits][0] : null;
}

const KEY_WORDS = () => Object.keys(ANCHORS).filter((k) => k !== 'X').concat(Object.keys(ALIASES));

/** Name of an anchor -> its key. Clear typos are corrected (fixed: 'typo'). */
export function resolveKey(word) {
  const w = word.toUpperCase();
  if (ANCHORS[w]) return { key: w };
  if (ALIASES[w]) return { key: ALIASES[w] };
  if (w.length < 4) return { key: w };
  const k = closest(w, KEY_WORDS(), (x) => ALIASES[x] || x);
  return k ? { key: k, fixed: 'typo' } : { key: w };
}

function resolveMods(list) {
  let fixed = false;
  const mods = list.map((m) => {
    if (MODIFIERS.includes(m)) return m;
    if (MOD_ALIASES[m]) { fixed = true; return MOD_ALIASES[m]; }
    const c = closest(m, MODIFIERS);
    if (c) { fixed = true; return c; }
    return m;
  });
  return { mods, fixed };
}

/**
 * All anchors in a text, with position. Small mistakes are corrected and marked:
 * a clear typo in the name (#LASNAME#) and a missing # at the end (#ARRIVAL).
 */
export function parseAnchors(text) {
  const out = [];
  if (!text) return out;
  const original = text; text = halfWidth(text);
  const modList = (t) => (t ? t.split(':').map((x) => x.trim().toUpperCase()).filter(Boolean) : []);
  const re = new RegExp(ANCHOR_RE.source, 'g');
  let m;
  while ((m = re.exec(text))) {
    const raw = original.slice(m.index, m.index + m[0].length);
    const r = resolveKey(m[1]);
    const mm = resolveMods(modList(m[2]));
    const a = { raw, key: r.key, mods: mm.mods, start: m.index, end: m.index + raw.length };
    if (r.fixed || mm.fixed) { a.fixed = 'typo'; a.typed = raw; }
    out.push(a);
  }
  let cleaned = text.replace(new RegExp(ANCHOR_RE.source, 'g'), (x) => ' '.repeat(x.length));
  // two words: "#LAST NAME#" is #LASTNAME#, "#DATE ARR#" is #DATE:ARR#
  cleaned = cleaned.replace(new RegExp(TWO_WORDS_RE.source, 'g'), (x, w1, w2, rest, at) => {
    const a = w1.toUpperCase(); const b = w2.toUpperCase();
    const mod = MODIFIERS.includes(b) ? b : null; const word = mod ? a : a + b;
    const key = ANCHORS[word] ? word : ALIASES[word];
    if (!key) return x;
    const mm = resolveMods((mod ? [mod] : []).concat(modList(rest)));
    const raw = original.slice(at, at + x.length);
    out.push({ raw, key, mods: mm.mods, start: at, end: at + x.length, fixed: 'typo', typed: raw });
    return ' '.repeat(x.length);
  });
  // missing # at the end: "#ARRIVAL" followed by a space, punctuation or the end of the text
  const re2 = new RegExp(STRAY_RE.source, 'g');
  while ((m = re2.exec(cleaned))) {
    const r = resolveKey(m[1]);
    if (!ANCHORS[r.key] || r.key === 'X') continue;
    const raw = original.slice(m.index, m.index + m[0].length);
    out.push({ raw, key: r.key, mods: [], start: m.index, end: m.index + raw.length, fixed: 'closing', typed: raw });
  }
  return out.sort((p, q) => p.start - q.start);
}

/** Replace every anchor in a text (same anchors as parseAnchors). */
function replaceAnchors(text, fn) {
  const list = parseAnchors(text);
  let out = ''; let pos = 0;
  for (const p of list) { out += text.slice(pos, p.start) + fn(p.raw, p); pos = p.end; }
  return out + text.slice(pos);
}
const stripAnchors = (text) => replaceAnchors(text, () => ' ');

function strayAnchors(text) {
  const cleaned = halfWidth(stripAnchors(text));
  const out = [];
  const re = new RegExp(STRAY_RE.source, 'g');
  let m;
  while ((m = re.exec(cleaned))) {
    const w = m[1].toUpperCase();
    const known = Object.keys(ANCHORS).concat(Object.keys(ALIASES)).some((k) => k.length > 1 && (k.startsWith(w) || w.startsWith(k)));
    out.push({ token: m[0].trim(), known });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Self-check code: proves that the student checked exactly this PDF with the self-check
// ---------------------------------------------------------------------------
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
/** SHA-256 in plain JavaScript (works also where WebCrypto is not available, e.g. some file:// pages). */
export function sha256(data) {
  const len = data.length; const bitLen = len * 8;
  const total = ((len + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(total); m.set(data); m[len] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000)); dv.setUint32(total - 4, bitLen >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K256[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += hh;
  }
  const out = new Uint8Array(32); const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O, U
const CODE_TYPES = ['arrival', 'departure', 'both'];
/** Self-check code for one PDF and one request type, e.g. "SC-7K3M-Q9XA". */
export function selfCheckCode(bytes, requestType) {
  const tag = new TextEncoder().encode(`SC1|${requestType}|`);
  const all = new Uint8Array(tag.length + bytes.length); all.set(tag); all.set(bytes, tag.length);
  const hsh = sha256(all);
  let bits = 0; let val = 0; let out = '';
  for (let i = 0; out.length < 8; i++) {
    val = (val << 8) | hsh[i]; bits += 8;
    while (bits >= 5 && out.length < 8) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
    val &= (1 << bits) - 1;
  }
  return `SC-${out.slice(0, 4)}-${out.slice(4)}`;
}
/** Normalise what the student typed: case, spaces, missing dashes, O/0 and I/L/1 confusions. */
export function normalizeCode(v) {
  const t = String(v || '').toUpperCase().replace(/[\s\-_.]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const m = t.match(/^SC([0-9A-Z]{8})$/);
  return m ? `SC-${m[1].slice(0, 4)}-${m[1].slice(4)}` : '';
}

// ---------------------------------------------------------------------------
// File names: required pattern "text_text.ext" (e.g. Rossi_Giulia.pdf), so files can be matched
// ---------------------------------------------------------------------------
const baseName = (n) => String(n || '').split(/[\\/]/).pop().trim();
/** Is this a file name like "Familyname_Firstname.pdf"? exts: allowed endings without dot. */
export function fileNameOk(name, exts = ['pdf']) {
  const n = baseName(name);
  const m = n.match(/^(.+)\.([A-Za-z0-9]+)$/);
  if (!m || !exts.includes(m[2].toLowerCase())) return false;
  const [a, ...rest] = m[1].split('_');
  return a.trim().length > 0 && rest.join('_').trim().length > 0;
}
export const SCREENSHOT_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'pdf'];

/** Checkbox "I could not add anchors" in the web form export (true / yes / the label / 1). */
export function noAnchorsTicked(record) {
  const v = String((record && record.noAnchors) || '').trim();
  return !!v && !/^(false|no|nein|0|off|-|\[\s*\]|null|undefined|n\/a)$/i.test(v);
}

export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTHS_DE = { mär: 2, mrz: 2, mae: 2, mai: 4, okt: 9, dez: 11 };
const monthOf = (w) => { const k = w.slice(0, 3).toLowerCase(); return MONTHS.indexOf(k) >= 0 ? MONTHS.indexOf(k) + 1 : k in MONTHS_DE ? MONTHS_DE[k] + 1 : 0; };
/**
 * Date of the export -> ISO date. Returns '' for an empty value and for a value that cannot be read.
 * monthFirst: the file writes dates like 10/31/2026.
 */
export function parseDate(v, monthFirst = false) {
  if (v === undefined || v === null) return '';
  const s = String(v).normalize('NFC').trim();
  if (!s) return '';
  if (/^\d{12,13}$/.test(s)) return isoLocal(new Date(Number(s))); // timestamp in ms
  // date and time with a time zone: the day on this computer counts (midnight in Munich is 22:00 or 23:00 UTC)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const dt = new Date(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isNaN(dt.getTime()) ? '' : isoLocal(dt);
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/);
  if (m) { const y = m[4].length === 2 ? 2000 + +m[4] : +m[4]; return monthFirst && m[2] === '/' ? iso(y, +m[1], +m[3]) : iso(y, +m[3], +m[1]); }
  m = s.match(/^(?:\p{L}{2,}\.?,?\s+)?(\d{1,2})\.?[\s-]+(\p{L}{3,})\.?,?[\s-]+(\d{4})(?!\d)/u); // 12 Oct 2026, 12. Oktober 2026, 12-Oct-2026
  if (m && monthOf(m[2])) return iso(+m[3], monthOf(m[2]), +m[1]);
  m = s.match(/^(?:\p{L}{2,}\.?,?\s+)?(\p{L}{3,})\.?\s+(\d{1,2}),?\s+(\d{4})(?!\d)/u); // Oct 12, 2026
  if (m && monthOf(m[1])) return iso(+m[3], monthOf(m[1]), +m[2]);
  m = s.match(/^\p{L}{3}\s+(\p{L}{3})\s+(\d{1,2})\s+\d{2}:\d{2}:\d{2}\s+\S+\s+(\d{4})$/u); // Mon Oct 12 00:00:00 CEST 2026
  if (m && monthOf(m[1])) return iso(+m[3], monthOf(m[1]), +m[2]);
  return '';
}
function iso(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
export function isoLocal(dt) { return iso(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()); }

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function normalizeRequestType(v) {
  const s = norm(v);
  if (!s) return '';
  if (s.includes('both') || (s.includes('arrival') && (s.includes('departure') || s.includes('stay')))) return 'both';
  if (s.includes('arrival')) return 'arrival';
  if (s.includes('departure') || s.includes('stay')) return 'departure';
  return '';
}

function decodeText(obj) {
  if (!obj) return '';
  if (obj instanceof PDFString || obj instanceof PDFHexString) return obj.decodeText();
  return '';
}

function parseDA(da) {
  const m = /([\d.]+)\s+Tf/.exec(da || '');
  return m ? parseFloat(m[1]) : 0;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

// Page text through pdf.js. measure(str) returns a relative width (any unit).
async function extractPageText(pdfjsLib, bytes, measure, password) {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(0), password, isEvalSupported: false, disableFontFace: true,
    useSystemFonts: false, stopAtErrors: false,
  });
  const doc = await task.promise;
  const pages = [];
  let lineCounter = 0; let sideways = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const vp = page.getViewport({ scale: 1 });
    const vlines = await verticalLines(pdfjsLib, page);
    const items = [];
    for (const it of tc.items) {
      if (!it.str) continue;
      const [a, b, c, d, e, f] = it.transform;
      if ((Math.abs(b) > 0.01 || a < 0) && parseAnchors(it.str).some((x) => ANCHORS[x.key])) sideways++;
      if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01 || a <= 0) continue; // only horizontal text
      const size = Math.abs(d) || Math.abs(a);
      items.push({ str: it.str, x: e, y: f, w: it.width, size });
    }
    // group into lines
    items.sort((p1, p2) => (p2.y - p1.y) || (p1.x - p2.x));
    const lines = [];
    for (const it of items) {
      const line = lines.find((l) => Math.abs(l.y - it.y) < Math.max(1.5, 0.3 * it.size));
      if (line) line.items.push(it); else lines.push({ y: it.y, items: [it] });
    }
    const out = [];
    for (const line of lines) {
      line.items.sort((p1, p2) => p1.x - p2.x);
      let str = '';
      const map = []; // char index -> {it, k}
      let prev = null;
      for (const it of line.items) {
        if (prev) {
          const gap = it.x - (prev.x + prev.w);
          if (gap > 0.2 * it.size && !str.endsWith(' ')) { str += ' '; map.push(null); }
        }
        for (let k = 0; k < it.str.length; k++) { map.push({ it, k }); }
        str += it.str;
        prev = it;
      }
      out.push({ y: line.y, str, map });
    }
    const boxes = items.filter((it) => !it.str.includes('#') && it.str.trim()).map((it) => ({ x: it.x, y: it.y - it.size * 0.2, w: it.w, h: it.size }));
    pages.push({ lines: out, boxes, vlines, width: vp.viewBox[2] - vp.viewBox[0], height: vp.viewBox[3] - vp.viewBox[1], x0: vp.viewBox[0], y0: vp.viewBox[1] });
  }
  await doc.destroy();

  const xAt = (it, k) => {
    const full = measure(it.str);
    if (!full) return it.x + (it.w * k) / Math.max(1, it.str.length);
    return it.x + it.w * (measure(it.str.slice(0, k)) / full);
  };

  const anchors = [];
  const plain = []; // text without anchors, per page, for duplicate search
  const stray = [];
  pages.forEach((pg, pi) => {
    const texts = [];
    for (const line of pg.lines) {
      const found = parseAnchors(line.str);
      for (const s of strayAnchors(line.str)) stray.push({ ...s, page: pi });
      texts.push(stripAnchors(line.str));
      const nextVisibleX = (from) => {
        for (let j = from; j < line.str.length; j++) {
          const c = line.map[j];
          if (c && line.str[j].trim()) return xAt(c.it, c.k);
        }
        return null;
      };
      line.idx = (line.idx ?? (lineCounter++));
      for (const a of found) {
        let i0 = a.start; while (i0 < a.end && !line.map[i0]) i0++;
        let i1 = a.end - 1; while (i1 > i0 && !line.map[i1]) i1--;
        const c0 = line.map[i0]; const c1 = line.map[i1];
        if (!c0 || !c1) continue;
        const x0 = xAt(c0.it, c0.k);
        const x1 = xAt(c1.it, c1.k + 1);
        const size = c0.it.size;
        const yMid = line.y + size * 0.3;
        const cap = (r) => {
          let right = r !== null ? r : pg.x0 + pg.width - 30;
          for (const v of pg.vlines) {
            if (v.x > x0 + 3 && v.x - 2 < right && v.y0 - 1 <= yMid && yMid <= v.y1 + 1) right = v.x - 2;
          }
          return right;
        };
        // a punctuation mark right after the anchor ("#PLACE#, ...") is redrawn after the value
        let trail = ''; let trailEnd = null; let rightAfterTrail = null;
        const tc = line.str[a.end]; const tm = line.map[a.end];
        if (tc && ',;.:'.includes(tc) && tm && (a.end + 1 >= line.str.length || !line.str[a.end + 1].trim())) {
          trail = tc; trailEnd = xAt(tm.it, tm.k + 1); rightAfterTrail = cap(nextVisibleX(a.end + 1));
        }
        anchors.push({
          ...a, source: 'text', page: pi, x: x0, y: line.y, w: Math.max(1, x1 - x0), size, right: cap(nextVisibleX(a.end)),
          line: `${pi}:${line.idx}`, lineStr: line.str, trail, trailEnd, rightAfterTrail,
        });
      }
    }
    plain.push(texts.join('\n'));
  });
  return { anchors, plain, stray, sideways, pageCount: pages.length, boxes: pages.map((p) => p.boxes) };
}

// Vertical lines (table borders) of a page, in PDF coordinates.
async function verticalLines(pdfjsLib, page) {
  const out = [];
  let ol;
  try { ol = await page.getOperatorList(); } catch (e) { return out; }
  const O = pdfjsLib.OPS;
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const mul = (m, c) => [m[0] * c[0] + m[1] * c[2], m[0] * c[1] + m[1] * c[3], m[2] * c[0] + m[3] * c[2], m[2] * c[1] + m[3] * c[3], m[4] * c[0] + m[5] * c[2] + c[4], m[4] * c[1] + m[5] * c[3] + c[5]];
  const tp = (x, y) => [x * ctm[0] + y * ctm[2] + ctm[4], x * ctm[1] + y * ctm[3] + ctm[5]];
  const addSeg = (p1, p2) => {
    if (Math.abs(p1[0] - p2[0]) < 1.5 && Math.abs(p1[1] - p2[1]) > 3) out.push({ x: (p1[0] + p2[0]) / 2, y0: Math.min(p1[1], p2[1]), y1: Math.max(p1[1], p2[1]) });
  };
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i]; const args = ol.argsArray[i];
    if (fn === O.save) stack.push(ctm);
    else if (fn === O.restore) ctm = stack.pop() || ctm;
    else if (fn === O.transform) ctm = mul(args, ctm);
    else if (fn === O.paintFormXObjectBegin) { stack.push(ctm); if (args && args[0]) ctm = mul(args[0], ctm); }
    else if (fn === O.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (fn === O.constructPath) {
      const ops = args[0]; const c = args[1];
      let k = 0; let cur = [0, 0];
      for (const op of ops) {
        if (op === O.moveTo) { cur = tp(c[k], c[k + 1]); k += 2; }
        else if (op === O.lineTo) { const n = tp(c[k], c[k + 1]); addSeg(cur, n); cur = n; k += 2; }
        else if (op === O.curveTo) { cur = tp(c[k + 4], c[k + 5]); k += 6; }
        else if (op === O.curveTo2 || op === O.curveTo3) { cur = tp(c[k + 2], c[k + 3]); k += 4; }
        else if (op === O.rectangle) {
          const [x, y, w, h] = [c[k], c[k + 1], c[k + 2], c[k + 3]]; k += 4;
          const a = tp(x, y); const b = tp(x + w, y + h);
          const wPg = Math.abs(b[0] - a[0]);
          if (wPg < 3) addSeg([(a[0] + b[0]) / 2, a[1]], [(a[0] + b[0]) / 2, b[1]]);
          else if (Math.abs(b[1] - a[1]) > 3) { addSeg([a[0], a[1]], [a[0], b[1]]); addSeg([b[0], a[1]], [b[0], b[1]]); }
        }
      }
    }
  }
  return out;
}

/** Programs that take single pages out of a PDF often leave links to form fields that do not exist any more. */
function dropBrokenFields(doc) {
  const clean = (arr, depth) => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const f = doc.context.lookup(arr.get(i));
      if (!(f instanceof PDFDict)) { arr.remove(i); continue; }
      const kids = doc.context.lookup(f.get(PDFName.of('Kids')));
      if (kids instanceof PDFArray && depth < 8) clean(kids, depth + 1);
    }
  };
  const acro = doc.context.lookup(doc.catalog.get(PDFName.of('AcroForm')));
  const fields = acro instanceof PDFDict && doc.context.lookup(acro.get(PDFName.of('Fields')));
  if (fields instanceof PDFArray) clean(fields, 0);
}

/**
 * Scans and landscape forms often carry a page rotation (/Rotate). Turn such pages upright for good: the content gets
 * a matrix, the form fields and text boxes get new positions. Afterwards "up" is up for every later step.
 * Returns how many pages were turned.
 */
function turnUpright(doc) {
  let n = 0; const seen = new Set();
  const nums = (arr) => arr.asArray().map((x) => { const v = doc.context.lookup(x); return v instanceof PDFNumber ? v.asNumber() : 0; });
  for (const page of doc.getPages()) {
    const r = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
    if (!r) continue;
    const box = page.getCropBox(); const { x: x0, y: y0, width: w, height: h } = box;
    const M = r === 90 ? [0, -1, 1, 0, -y0, x0 + w] : r === 180 ? [-1, 0, 0, -1, x0 + w, y0 + h] : [0, 1, -1, 0, y0 + h, -x0];
    const pt = (x, y) => [x * M[0] + y * M[2] + M[4], x * M[1] + y * M[3] + M[5]];
    const turn = ([a, b, c, d]) => { const p = pt(a, b); const q = pt(c, d); return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]; };
    page.node.normalize();
    const stream = (t) => doc.context.register(doc.context.flateStream(t));
    page.node.wrapContentStreams(stream(`q ${M.join(' ')} cm\n`), stream('\nQ\n'));
    const W = r === 180 ? w : h; const H = r === 180 ? h : w;
    for (const k of ['MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(PDFName.of(k));
    page.node.set(PDFName.of('MediaBox'), doc.context.obj([0, 0, W, H]));
    page.node.set(PDFName.of('CropBox'), doc.context.obj([0, 0, W, H]));
    page.node.set(PDFName.of('Rotate'), PDFNumber.of(0));
    const annots = page.node.Annots();
    for (let i = 0; annots && i < annots.size(); i++) {
      const dict = doc.context.lookup(annots.get(i));
      if (!(dict instanceof PDFDict) || seen.has(dict)) continue;
      seen.add(dict);
      const rect = dict.lookup(PDFName.of('Rect'));
      if (rect instanceof PDFArray && rect.size() === 4) dict.set(PDFName.of('Rect'), doc.context.obj(turn(nums(rect))));
      const mk = dict.lookup(PDFName.of('MK'));
      if (mk instanceof PDFDict) { const old = mk.lookup(PDFName.of('R')); const v = ((old instanceof PDFNumber ? old.asNumber() : 0) - r + 360) % 360; if (v) mk.set(PDFName.of('R'), PDFNumber.of(v)); else mk.delete(PDFName.of('R')); }
      const walk = (o, depth) => { // appearance streams: turn them with the page
        const st = doc.context.lookup(o);
        if (!st || seen.has(st)) return;
        if (st.dict instanceof PDFDict) {
          seen.add(st);
          const mx = st.dict.lookup(PDFName.of('Matrix'));
          const [a, b, c, d, e, f] = mx instanceof PDFArray && mx.size() === 6 ? nums(mx) : [1, 0, 0, 1, 0, 0];
          st.dict.set(PDFName.of('Matrix'), doc.context.obj([a * M[0] + b * M[2], a * M[1] + b * M[3], c * M[0] + d * M[2], c * M[1] + d * M[3], e * M[0] + f * M[2], e * M[1] + f * M[3]]));
        } else if (st instanceof PDFDict && depth < 2) for (const [, v] of st.entries()) walk(v, depth + 1);
      };
      const ap = dict.get(PDFName.of('AP')); if (ap) walk(ap, 0);
    }
    n++;
  }
  return n;
}

function detectFieldsAndAnnots(doc) {
  const anchors = [];
  const plain = [];
  const stray = [];
  const emptyFields = [];
  const checkboxes = [];
  const pages = doc.getPages();
  const pageOfRef = new Map();
  // map annotation refs to pages
  pages.forEach((pg, pi) => {
    const annots = pg.node.Annots();
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      if (ref && ref.toString) pageOfRef.set(ref.toString(), pi);
    }
  });

  // form fields
  let form = null;
  try { form = doc.getForm(); } catch (e) { form = null; }
  if (form) {
    for (const field of form.getFields()) {
      if (field instanceof PDFCheckBox) {
        let on = false;
        try { on = field.isChecked(); } catch (e) { on = false; }
        checkboxes.push({ name: field.getName(), checked: on });
        continue;
      }
      if (!(field instanceof PDFTextField)) continue;
      let val = '';
      try { val = field.getText() || ''; } catch (e) { val = ''; }
      const found = parseAnchors(val);
      for (const s of strayAnchors(val)) stray.push(s);
      if (!found.length) {
        if (!val.trim()) emptyFields.push(field.getName());
        else plain.push(val);
        continue;
      }
      const rest = stripAnchors(val).trim();
      if (rest) plain.push(rest);
      const widgets = field.acroField.getWidgets();
      let daSize = parseDA(field.acroField.getDefaultAppearance()); let tiny = false;
      if (daSize && daSize < 5) { daSize = 0; tiny = true; }
      widgets.forEach((wdg, wi) => {
        const r = wdg.getRectangle();
        let pi = 0;
        try {
          const pg = form.findWidgetPage(wdg);
          pi = pages.indexOf(pg);
        } catch (e) { pi = 0; }
        for (const a of found) {
          anchors.push({
            ...a, source: 'field', fieldName: field.getName(), widget: wi, page: Math.max(0, pi),
            x: r.x, y: r.y, w: r.width, h: r.height, size: daSize || Math.min(11, r.height * 0.7), fieldValue: val, tiny,
          });
        }
      });
    }
  }

  // FreeText annotations (Edge, Firefox, Acrobat Reader, macOS Preview)
  pages.forEach((pg, pi) => {
    const annots = pg.node.Annots();
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const dict = doc.context.lookup(ref);
      if (!(dict instanceof PDFDict)) continue;
      const sub = dict.get(PDFName.of('Subtype'));
      if (!sub || sub.toString() !== '/FreeText') continue;
      let text = decodeText(dict.lookup(PDFName.of('Contents')));
      if (!text) {
        const rc = decodeText(dict.lookup(PDFName.of('RC')));
        text = rc.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      }
      const found = parseAnchors(text);
      for (const s of strayAnchors(text)) stray.push({ ...s, page: pi });
      if (!found.length) { if (text.trim()) plain.push(text); continue; }
      const rest = stripAnchors(text).trim();
      if (rest) plain.push(rest);
      const rectArr = dict.lookup(PDFName.of('Rect'));
      const nums = rectArr instanceof PDFArray ? rectArr.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : [0, 0, 0, 0];
      const [x1, y1, x2, y2] = [Math.min(nums[0], nums[2]), Math.min(nums[1], nums[3]), Math.max(nums[0], nums[2]), Math.max(nums[1], nums[3])];
      const da = decodeText(dict.lookup(PDFName.of('DA'))) || '';
      const size = parseDA(da) || 11;
      for (const a of found) {
        anchors.push({
          ...a, source: 'annot', annotRef: ref.toString(), page: pi, x: x1, y: y1, w: x2 - x1, h: y2 - y1,
          size, annotText: text,
        });
      }
    }
  });
  return { anchors, plain, stray, emptyFields, checkboxes };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------
function valueFor(key, ctx) {
  const def = ANCHORS[key];
  const r = ctx.record; const s = ctx.settings; const p = ctx.profile || {};
  if (def.special === 'today') return { text: fmtDate(ctx.today) };
  if (def.special === 'stamp') return s.stampDataUrl ? { image: true } : { missing: 'staff' };
  if (def.special === 'cross') return { text: 'X', cross: true };
  if (def.field === '__full') {
    const t = `${(r.firstName || '').trim()} ${(r.lastName || '').trim()}`.trim();
    return t ? { text: t } : { missing: 'student' };
  }
  if (def.field) {
    const v = r[def.field];
    if (def.date) return v ? { text: fmtDate(v), iso: v } : { missing: 'student' };
    return v && String(v).trim() ? { text: String(v).trim() } : { missing: 'student' };
  }
  if (def.setting) { const v = s[def.setting]; return v && String(v).trim() ? { text: String(v).trim() } : { missing: 'staff' }; }
  if (def.profile) { const v = p[def.profile]; return v && String(v).trim() ? { text: String(v).trim() } : { missing: 'staff' }; }
  return { missing: 'staff' };
}

// ---------------------------------------------------------------------------
// Digital signature (PKCS#7 detached, SHA-256) with a .p12 / .pfx certificate
// ---------------------------------------------------------------------------
const latin1 = (bytes) => { let out = ''; const CH = 0x8000; for (let i = 0; i < bytes.length; i += CH) out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH)); return out; };

/** Read a .p12 / .pfx file. Throws with a readable message. */
export function readCertificate(p12Bytes, passphrase) {
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(latin1(p12Bytes)), false, passphrase);
  } catch (e) {
    throw new Error(/mac|password|decrypt|invalid/i.test(e.message) ? 'Wrong password, or the file is not a valid .p12/.pfx certificate.' : 'Cannot read the certificate file: ' + e.message);
  }
  const keys = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [])
    .concat(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []);
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).map((b) => b.cert).filter(Boolean);
  if (!keys.length || !keys[0].key) throw new Error('The certificate file contains no private key.');
  if (!certs.length) throw new Error('The certificate file contains no certificate.');
  // the signing certificate is the one that matches the private key
  const key = keys[0].key;
  const cert = certs.find((c) => c.publicKey && c.publicKey.n && key.n && c.publicKey.n.equals(key.n)) || certs[0];
  const field = (attrs, name) => { const f = attrs.getField(name); return f ? f.value : ''; };
  return {
    name: field(cert.subject, 'CN') || field(cert.subject, 'O') || 'Unknown',
    email: field(cert.subject, 'E') || (cert.subject.attributes.find((a) => a.name === 'emailAddress') || {}).value || '',
    issuer: field(cert.issuer, 'CN') || field(cert.issuer, 'O') || '',
    notBefore: cert.validity.notBefore, notAfter: cert.validity.notAfter,
    selfSigned: cert.isIssuer(cert),
    chainLength: certs.length,
  };
}

function addSignaturePlaceholder(doc, meta) {
  const byteRange = PDFArray.withContext(doc.context);
  byteRange.push(PDFNumber.of(0));
  for (let i = 0; i < 3; i++) byteRange.push(PDFName.of('**********'));
  const str = (t) => ([...t].some((c) => c.charCodeAt(0) > 127) ? PDFHexString.fromText(t) : PDFString.of(t));
  const sigDict = doc.context.obj({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: byteRange,
    Contents: PDFHexString.of('0'.repeat(meta.signatureLength * 2)),
    Reason: str(meta.reason), M: PDFString.fromDate(meta.time), ContactInfo: str(meta.contact || ''),
    Name: str(meta.name || ''), Location: str(meta.location || ''),
    Prop_Build: { Filter: { Name: 'Adobe.PPKLite' }, App: { Name: 'Exchange Confirmation Tool' } },
    // certification signature (DocMDP): PDF viewers block changes to the content.
    // P 2: only filling in form fields and adding signatures stay possible (e.g. the home university signs too).
    ...(meta.certify ? { Reference: [{ Type: 'SigRef', TransformMethod: 'DocMDP', TransformParams: { Type: 'TransformParams', P: meta.certify, V: '1.2' } }] } : {}),
  });
  const buf = new Uint8Array(sigDict.sizeInBytes());
  sigDict.copyBytesInto(buf, 0);
  const sigRef = doc.context.register(PDFInvalidObject.of(buf));
  if (meta.certify) doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: sigRef }));
  const page = doc.getPages()[0];
  const ap = doc.context.formXObject([], { BBox: [0, 0, 0, 0], Resources: {} });
  const widget = doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [0, 0, 0, 0], V: sigRef,
    T: PDFString.of(`Signature ${meta.time.toISOString().slice(0, 10)}`), F: 132, P: page.ref, AP: { N: doc.context.register(ap) },
  }));
  let annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) { annots = doc.context.obj([]); page.node.set(PDFName.of('Annots'), annots); }
  annots.push(widget);
  let acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (!acro) { acro = doc.context.obj({ Fields: [] }); doc.catalog.set(PDFName.of('AcroForm'), doc.context.register(acro)); }
  acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  let fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!fields) { fields = doc.context.obj([]); acro.set(PDFName.of('Fields'), fields); }
  fields.push(widget);
}

/** Remove existing signature fields (before a new full signature). Returns how many were removed. */
function removeSignatures(doc) {
  let n = 0;
  const isSig = (d) => d instanceof PDFDict && (String(d.get(PDFName.of('FT'))) === '/Sig' || (d.lookupMaybe(PDFName.of('Parent'), PDFDict) && String(d.lookupMaybe(PDFName.of('Parent'), PDFDict).get(PDFName.of('FT'))) === '/Sig'));
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) if (isSig(doc.context.lookup(annots.get(i)))) { annots.remove(i); n++; }
  }
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (acro) {
    const fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (fields) for (let i = fields.size() - 1; i >= 0; i--) if (isSig(doc.context.lookup(fields.get(i)))) fields.remove(i);
    acro.delete(PDFName.of('SigFlags'));
  }
  doc.catalog.delete(PDFName.of('Perms'));
  return n;
}

/**
 * Check the last signature of a PDF: is the signed byte range unchanged, and does it cover the whole file?
 * (Integrity only. Trust in the certificate is not checked.)
 */
export async function checkSignatureIntegrity(bytes) {
  const s = latin1(bytes);
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let m; let last = null; let count = 0;
  while ((m = re.exec(s))) { last = m.slice(1).map(Number); count++; }
  if (!last) return { signed: false };
  const [a, b, c, d] = last;
  if (a !== 0 || c + d > bytes.length || b > c) return { signed: true, ok: false, why: 'invalid byte range' };
  const coversAll = c + d === bytes.length;
  let hex = s.slice(b + 1, c - 1).replace(/[^0-9a-fA-F]/g, '');
  let digest = null;
  try {
    const asn = forge.asn1.fromDer(forge.util.hexToBytes(hex), { strict: false, parseAllBytes: false });
    const OID = forge.asn1.oidToDer('1.2.840.113549.1.9.4').getBytes();
    const find = (node) => {
      if (!node || !Array.isArray(node.value)) return null;
      const v = node.value;
      if (v.length === 2 && v[0].type === forge.asn1.Type.OID && v[0].value === OID) return v[1].value[0].value;
      for (const ch of v) { const r = find(ch); if (r) return r; }
      return null;
    };
    digest = find(asn);
  } catch (e) { return { signed: true, ok: false, why: 'unreadable signature' }; }
  if (!digest) return { signed: true, ok: false, why: 'no message digest' };
  const data = new Uint8Array(b + d);
  data.set(bytes.subarray(0, b), 0);
  data.set(bytes.subarray(c, c + d), b);
  const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data));
  const ok = latin1(h) === digest;
  return { signed: true, count, ok, coversAll, why: ok ? (coversAll ? '' : 'changes after signing') : 'content changed' };
}

// ---------------------------------------------------------------------------
// Main entry: check and fill one document
// ---------------------------------------------------------------------------
/**
 * @param {Uint8Array} bytes  input PDF
 * @param {object} record    data from the web form (ISO dates)
 * @param {object} settings  host data, stamp, password, profiles
 * @param {object} env       { pdfjsLib, fontkit, fontBytes, measure, today }
 */
export async function processDocument(bytes, record, settings, env) {
  // a hidden date field of the web form keeps its old value: a request for an arrival has no departure date
  if (record.requestType === 'arrival' && record.departure) record = { ...record, departure: '' };
  record = { ...record };
  for (const [k, v] of Object.entries(record)) if (typeof v === 'string') record[k] = v.normalize('NFC'); // names typed on a Mac
  const res = { status: 'ok', reasons: [], warnings: [], staffErrors: [], marks: [], output: null, phase: '', anchors: [], corrected: [] };
  const today = env.today;
  // codes first: later steps hand the bytes to pdf.js
  const codes = settings.requireSelfCheckCode ? Object.fromEntries(CODE_TYPES.map((t) => [t, selfCheckCode(bytes, t)])) : null;
  if (settings.requireSignature && !env.signer) {
    res.status = 'error';
    res.staffErrors.push('A digital signature is required, but no certificate is in use. Load your certificate under "Certificates" and run again.');
    return res;
  }
  const profile = (settings.profiles || [])[settings.activeProfile || 0] || {};
  const ctx = { record, settings, profile, today };

  // 1. Open the PDF
  let doc;
  let wasEncrypted = false;
  const load = async (opt) => { const d = await PDFDocument.load(bytes, { ...opt, updateMetadata: false }); if (!d.getPages().every((p) => p.getWidth() > 0)) throw new Error('no pages'); return d; }; // a damaged file often fails only here
  try {
    doc = await load({});
    if (doc.isEncrypted) throw new Error('encrypted');
  } catch (e) {
    doc = null;
    wasEncrypted = true;
    for (const pw of ['', settings.ownerPassword].filter((x) => x !== undefined)) {
      try { doc = await load({ password: pw }); break; } catch (e2) { doc = null; }
    }
    if (!doc) {
      res.status = 'rejected';
      res.reasons.push('We cannot open your PDF. It is damaged or protected with a password. Please upload a PDF without password protection.');
      return res;
    }
  }
  doc.registerFontkit(env.fontkit);
  dropBrokenFields(doc);

  // 2. Pending anchors from an earlier arrival-only run (phase 2)
  if (wasEncrypted) {
    // pdf-lib does not decrypt the strings of the Info dictionary: start a clean one
    const info = doc.getInfoDict();
    for (const k of info.keys()) info.delete(k);
  }
  const toolData = readToolData(doc) || {};
  const pending = toolData.pending || null;
  const done = toolData.done || null;
  const prevSig = await checkSignatureIntegrity(bytes);
  if (prevSig.signed && pending && (!prevSig.ok || !prevSig.coversAll)) {
    res.status = 'rejected';
    res.reasons.push('The PDF was changed after we signed the arrival part. Please upload exactly the PDF that we sent you, without any changes.');
    return res;
  }
  if (prevSig.signed && removeSignatures(doc)) {
    res.warnings.push(pending ? 'The digital signature of the arrival part is replaced by one new signature for the whole document.' : 'The uploaded PDF already had a digital signature. It was removed.');
  }
  if (done && !pending) {
    res.status = 'error';
    res.staffErrors.push(`This PDF was already completed by the tool on ${fmtDate(done.on)}. Nothing to do. If the student needs something else, send the entry back and ask for the original form of the home university.`);
    return res;
  }
  if (pending && settings.requireSignature && !prevSig.signed && !wasEncrypted) {
    res.status = 'rejected';
    res.reasons.push('The signature of the arrival part is missing in your PDF. Please upload exactly the PDF that we sent you, without any changes. Do not print it or save it again.');
    return res;
  }
  if (pending && prevSig.count > 1) res.warnings.push('Somebody added another signature after we signed the arrival part. Please compare the arrival part with your records.');
  let upright = bytes; // what pdf.js reads
  if (!pending && turnUpright(doc)) {
    upright = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
    doc = await PDFDocument.load(upright, { updateMetadata: false });
    doc.registerFontkit(env.fontkit);
    upright = new Uint8Array(upright);
  }

  // 3. Detect anchors
  let textRes;
  try {
    textRes = await extractPageText(env.pdfjsLib, upright, env.measure, settings.ownerPassword || '');
  } catch (e) {
    try { textRes = await extractPageText(env.pdfjsLib, upright, env.measure, ''); } catch (e2) { textRes = { anchors: [], plain: [], stray: [] }; }
  }
  const fa = detectFieldsAndAnnots(doc);
  let anchors = [...textRes.anchors, ...fa.anchors];
  const plainText = [...textRes.plain, ...fa.plain].join('\n');
  const stray = [...(textRes.stray || []), ...fa.stray];
  // Departure part: only the stored places count. The old anchors under the white boxes were checked the first time.
  if (pending) { anchors = []; stray.length = 0; }
  res.anchors = anchors.map((a) => ({ key: a.key, raw: a.raw, mods: a.mods, page: a.page + 1, source: a.source }));

  const reject = (msg) => { res.reasons.push(msg); };

  // 4. Syntax checks
  const unknown = anchors.filter((a) => !ANCHORS[a.key]);
  for (const a of unknown) reject(`Unknown anchor ${a.raw} (page ${a.page + 1}). Please check the spelling. Allowed anchors are listed on the web form page.`);
  for (const a of anchors) {
    const bad = a.mods.filter((m) => !MODIFIERS.includes(m));
    if (bad.length) reject(`Unknown option ":${bad.join(':')}" in ${a.raw} (page ${a.page + 1}). Allowed options are :FILLED, :ARR and :DEP.`);
    a.filled = a.mods.includes('FILLED');
    a.tag = a.mods.includes('ARR') ? 'ARR' : (a.mods.includes('DEP') ? 'DEP' : '');
  }
  for (const s of stray) {
    if (s.known) reject(`Incomplete anchor "${s.token}"${s.page !== undefined ? ` (page ${s.page + 1})` : ''}. Every anchor needs a # at the start and at the end, for example #LASTNAME#. If the anchor is split over two lines, use a smaller font size so that it fits on one line.`);
    else res.warnings.push(`Text "${s.token}" looks like an anchor but is not one. Please check.`);
  }
  anchors = anchors.filter((a) => ANCHORS[a.key]);
  if (anchors.length && noAnchorsTicked(record)) res.warnings.push('The student ticked "could not add anchors", but the PDF has anchors. The tool used them.');
  for (const a of anchors.filter((x) => x.fixed)) {
    res.corrected.push({ typed: a.typed, key: a.key, mods: a.mods, page: a.page + 1, why: a.fixed });
    res.warnings.push(`${a.fixed === 'closing' ? 'Missing # at the end of' : 'Typo in'} "${a.typed}" (page ${a.page + 1}): read as #${[a.key, ...a.mods].join(':')}#. Please check this place.`);
  }

  const has = (key, pred = () => true) => anchors.some((a) => a.key === key && pred(a));
  const open = (a) => !a.filled;

  // 5. Decide the mode
  let mode = record.requestType || '';
  const notes = [];
  if (pending) {
    mode = 'phase2';
  } else if (record.requestType === 'both' && (/arrival ?(part|done)|arrivaldone|depsubmitted|departure part/i.test(String(record.status || '')) || String(record.signedPdf || '').trim())) {
    // the arrival part was signed earlier: the student must upload exactly that PDF again
    res.status = 'rejected';
    reject('We already signed the arrival part of your document. For the departure part, please upload exactly the PDF that we sent you after your arrival, without any changes.');
    return res;
  } else {
    if (!anchors.length && noAnchorsTicked(record)) {
      // escape hatch of the web form: the student could not add anchors
      res.status = 'manual';
      res.warnings.push(`The student could not add anchors${record.noAnchorsReason ? `. Reason: "${String(record.noAnchorsReason).trim()}"` : ''}. Please fill in and sign this form by hand.`);
      return res;
    }
    if (!anchors.length) {
      res.status = 'rejected';
      if (textRes.sideways) reject('The anchors in your PDF stand sideways. Please turn the page upright first (for example in Adobe Acrobat Reader or Preview), then type the anchors and save the PDF.');
      else reject('We found no anchors in your PDF. Please type the anchors (for example #LASTNAME#) into the form digitally. Handwritten anchors do not work.');
      return res;
    }
    if (!mode) {
      mode = record.departure ? (record.arrival ? 'both' : 'departure') : 'arrival';
      res.warnings.push(`No request type in the data. The tool assumed "${mode}".`);
    }
  }
  const stampArr = has('STAMP', (a) => a.tag === 'ARR');
  const stampDep = has('STAMP', (a) => a.tag === 'DEP');
  const split = stampArr && stampDep;
  if ((stampArr || stampDep) && !split) {
    reject('You used :ARR or :DEP on #STAMP#, but the document needs both #STAMP:ARR# (arrival part) and #STAMP:DEP# (departure part). If your form has only one signature field, use #STAMP# without an option.');
  }

  if (mode === 'arrival' && (split || has('DEPARTURE', (a) => open(a) && a.tag === 'DEP'))) {
    mode = 'both';
    notes.push('Document has an arrival part and a departure part. Processed as "arrival and departure".');
  }
  if (mode === 'arrival' && has('DEPARTURE', open)) {
    reject('Your document contains #DEPARTURE#, but you requested a confirmation of arrival. We cannot confirm a departure date in the future. For an expected end date, use #EXPDEPARTURE#. If the form also has a departure part with its own signature field, mark the parts with :ARR and :DEP.');
  }

  // run = which anchors we fill now. 'all' or 'arrival' (phase 1)
  let run = 'all';
  if (mode === 'both') {
    const depReady = record.departure && record.departure <= today;
    if (depReady) run = 'all';
    else if (split) run = 'arrival';
    else {
      reject('Your document has only one signature field for the whole stay (arrival and departure). We can sign it only on or after your last academic activity. Please submit it again then, as a confirmation of departure. If the form has separate signature fields for arrival and departure, mark them with #STAMP:ARR# and #STAMP:DEP#.');
    }
  }

  // 6. Required anchors (not in phase 2: they were checked in phase 1)
  if (mode !== 'phase2') {
    const missing = [];
    if (!has('FULLNAME') && !(has('FIRSTNAME') && has('LASTNAME'))) missing.push('your name (#FULLNAME#, or #FIRSTNAME# and #LASTNAME#)');
    if (!has('DATE')) missing.push('#DATE# (date of signature)');
    if (!has('STAMP')) missing.push('#STAMP# (stamp and signature)');
    if ((mode === 'arrival' || mode === 'both') && !has('ARRIVAL')) missing.push('#ARRIVAL#');
    if ((mode === 'departure' || mode === 'both') && !has('DEPARTURE')) missing.push('#DEPARTURE#');
    if (missing.length) reject(`Required anchors are missing: ${missing.join(', ')}.`);
    if (split && !has('DATE', (a) => a.tag === 'ARR')) res.warnings.push('Split document without #DATE:ARR#. Check that the arrival part has a date.');
    if (split && !has('DATE', (a) => a.tag === 'DEP')) res.warnings.push('Split document without #DATE:DEP#. Check that the departure part has a date.');
  }

  // 7. Which anchors to write now
  const isDepOnly = (a) => a.tag === 'DEP' || (a.key === 'DEPARTURE' && !a.filled);
  let toWrite; let toKeep = [];
  if (mode === 'phase2') {
    // only the stored anchors; the old anchors under the white boxes are ignored
    toWrite = (pending.anchors || []).map((a) => ({ ...a, fromPending: true }));
  } else if (run === 'arrival') {
    toWrite = anchors.filter((a) => !isDepOnly(a));
    toKeep = anchors.filter((a) => isDepOnly(a));
  } else {
    toWrite = anchors;
  }

  // 8. Values and date rules
  const datesUsed = {};
  for (const a of toWrite) {
    if (a.filled) continue;
    const v = valueFor(a.key, ctx);
    a.value = v;
    const raw = v.missing === 'student' && record.unreadable && record.unreadable[ANCHORS[a.key].field];
    if (raw) {
      res.staffErrors.push(`The tool cannot read the ${ANCHORS[a.key].label.toLowerCase()} "${raw}" from the export. Please click "Edit data…" and enter the date.`);
    } else if (v.missing === 'student') {
      reject(`Your document contains ${a.raw || '#' + a.key + '#'}, but the web form has no value for "${ANCHORS[a.key].label}". Please edit your entry and add it.`);
    } else if (v.missing === 'staff') {
      res.staffErrors.push(`Settings: no value for #${a.key}# (${ANCHORS[a.key].label}).`);
    }
    if (ANCHORS[a.key].date && v.iso) datesUsed[a.key] = v.iso;
  }
  if (datesUsed.ARRIVAL && datesUsed.ARRIVAL > today) reject(`Your arrival date (${fmtDate(datesUsed.ARRIVAL)}) is in the future. We sign only on or after the day of your first academic activity.`);
  if (datesUsed.DEPARTURE && datesUsed.DEPARTURE > today && !res.reasons.some((x) => x.includes('only one signature field'))) reject(`Your departure date (${fmtDate(datesUsed.DEPARTURE)}) is in the future. We sign only on or after the day of your last academic activity.`);
  if (record.arrival && record.departure && record.departure < record.arrival) reject('Your departure date is before your arrival date. Please correct your entry.');
  if (settings.earliestDate && datesUsed.ARRIVAL && datesUsed.ARRIVAL < settings.earliestDate) reject(`Your arrival date (${fmtDate(datesUsed.ARRIVAL)}) is before the start of the semester (${fmtDate(settings.earliestDate)}). This is the earliest date we can confirm. Please edit your entry and enter this date.`);
  if (datesUsed.ARRIVAL && (settings.winterStart || settings.summerStart)) {
    const start = semesterStart(record.semester, record.acadYear, settings);
    if (start === null) res.warnings.push(`Could not find the semester start from "${record.semester || ''}" / "${record.acadYear || ''}". Please check the arrival date by hand.`);
    else if (datesUsed.ARRIVAL < start) reject(`Your arrival date (${fmtDate(datesUsed.ARRIVAL)}) is before the start of your semester (${fmtDate(start)}). ${fmtDate(start)} is the earliest date we can confirm, also if your first activity (e.g. a language course) was earlier. Please edit your entry and enter ${fmtDate(start)}.`);
  }
  if (mode === 'phase2' && !record.departure && !(record.unreadable && record.unreadable.departure)) reject('Please enter your departure date in the web form.');
  if ((datesUsed.DEPARTURE || datesUsed.ARRIVAL) && settings.winterStart && settings.summerStart) {
    const end = semesterEnd(record.semester, record.acadYear, settings);
    for (const [key, label] of [['ARRIVAL', 'arrival'], ['DEPARTURE', 'departure']]) {
      if (end && datesUsed[key] && datesUsed[key] > end) {
        reject(`Your ${label} date (${fmtDate(datesUsed[key])}) is after the end of your stay's semester (${fmtDate(end)}). This is the latest date we can confirm. If you stay for the whole academic year, please choose "Academic year" as duration of stay. Please edit your entry.`);
      }
    }
  }
  // proof of the last exam: needed whenever a departure is confirmed (not for arrival only)
  const writesDeparture = toWrite.some((a) => a.key === 'DEPARTURE' && !a.filled) || record.requestType === 'departure';
  if (settings.requireExamProof && writesDeparture && !String(record.screenshot || '').trim()) {
    reject('Please upload the screenshot of your exam list in the web form. We need it for every confirmation of departure / stay.');
  }

  // file names: required pattern, so that every file can be matched to its entry
  if (settings.requireFileNames && mode !== 'phase2') {
    const formName = /\.[a-z0-9]+$/i.test(String(record.fileName || '')) ? record.fileName : env.fileName;
    if (formName && !fileNameOk(formName, ['pdf'])) reject(`Please name your form PDF like this: Familyname_Firstname.pdf (for example Rossi_Giulia.pdf). Your file is called "${baseName(formName)}". Rename it and upload it again.`);
    const shot = String(record.screenshot || '').trim();
    if (shot && !fileNameOk(shot, SCREENSHOT_EXTS)) reject(`Please name your exam list screenshot like this: Familyname_Firstname_exams.png (for example Rossi_Giulia_exams.png). Your file is called "${baseName(shot)}". Rename it and upload it again.`);
    else if (shot && formName && baseName(shot).toLowerCase() === baseName(formName).toLowerCase()) reject('Your exam list screenshot has the same file name as your form. Please give it another name, for example Rossi_Giulia_exams.png.');
  }

  // self-check code: the student must have checked exactly this PDF with the self-check
  // (not for the departure part: there the PDF is ours, and our signature proves that nothing was changed)
  if (codes && mode !== 'phase2') {
    const typed = normalizeCode(record.selfCheckCode);
    const type = CODE_TYPES.includes(record.requestType) ? record.requestType : '';
    if (!String(record.selfCheckCode || '').trim()) {
      reject('Please check your PDF with the Anchor Self-Check and enter the code it shows in the web form ("Self-check code").');
    } else if (!type || typed !== codes[type]) {
      const other = CODE_TYPES.find((t) => t !== type && typed === codes[t]);
      if (other) reject(`Your self-check code belongs to another request type. In the Anchor Self-Check, choose the same request type as in the web form, check your PDF again and enter the new code.`);
      else reject('Your self-check code does not match the uploaded PDF. Please check exactly the PDF that you upload with the Anchor Self-Check and enter the code it shows. If you change or save the PDF again, you get a new code.');
    }
  }

  // 8b. Values from list fields must be names, not internal IDs of the web form
  for (const key of ['HOMEUNI', 'COUNTRY']) {
    const a = toWrite.find((x) => x.key === key && !x.filled && x.value && x.value.text);
    if (a && /^[0-9]+$/.test(a.value.text)) res.staffErrors.push(`The value for #${key}# is "${a.value.text}". This looks like an internal ID of the web form, not a name. Please check the CSV export.`);
  }

  // departure part: the PDF must belong to this student (two files can be mixed up)
  if (mode === 'phase2' && norm(record.lastName).length >= 2 && !norm(plainText).includes(norm(record.lastName))) {
    res.warnings.push(`The family name "${record.lastName}" is not in the text of this PDF. Please check that the file belongs to this student.`);
  }

  // 9. Duplicate check: value already in the document but anchor without :FILLED
  for (const key of ['LASTNAME', 'FULLNAME', 'HOMEUNI', 'STUDENTID', 'HOMEID']) {
    const a = mode !== 'phase2' && toWrite.find((x) => x.key === key && !x.filled && x.value && x.value.text);
    if (!a) continue;
    const needle = norm(key === 'FULLNAME' ? record.lastName : a.value.text);
    if (needle.length >= 3 && norm(plainText).includes(needle)) {
      res.warnings.push(`"${key === 'FULLNAME' ? record.lastName : a.value.text}" already appears in the document, and #${key}# has no :FILLED. It may now appear twice. Please check.`);
    }
  }
  if (fa.checkboxes.length) {
    const ticked = fa.checkboxes.filter((c) => c.checked).map((c) => c.name);
    if (!ticked.length && !anchors.some((x) => x.key === 'X')) res.warnings.push(`The PDF has ${fa.checkboxes.length} checkbox(es), but none is ticked: ${fa.checkboxes.slice(0, 6).map((c) => c.name).join(', ')}${fa.checkboxes.length > 6 ? ' …' : ''}. Please check if the student must tick one.`);
    else if (ticked.length) res.warnings.push(`Ticked checkbox(es) in the PDF: ${ticked.slice(0, 6).join(', ')}${ticked.length > 6 ? ' …' : ''}. Please check that this is correct.`);
  }
  if (fa.emptyFields.length) res.warnings.push(`The PDF has ${fa.emptyFields.length} empty form field(s) without anchor: ${fa.emptyFields.slice(0, 6).join(', ')}${fa.emptyFields.length > 6 ? ' …' : ''}. Please check if something is missing.`);
  if (notes.length) res.warnings.push(...notes);

  if (res.reasons.length) { res.status = 'rejected'; return res; }
  if (res.staffErrors.length) { res.status = 'error'; return res; }

  // 10. Write
  const font = await doc.embedFont(env.fontBytes, { subset: true });
  const fkFont = env.fontkit.create(env.fontBytes);
  let stampImg = null;
  if (toWrite.some((a) => a.key === 'STAMP' && !a.filled)) {
    const b64 = settings.stampDataUrl.split(',')[1];
    const imgBytes = Uint8Array.from(atobPoly(b64), (c) => c.charCodeAt(0));
    stampImg = settings.stampDataUrl.startsWith('data:image/png') ? await doc.embedPng(imgBytes) : await doc.embedJpg(imgBytes);
  }
  const pages = doc.getPages();
  const black = rgb(0, 0, 0);

  const checkGlyphs = (t) => {
    for (const ch of t) {
      if (ch.trim() && !fkFont.hasGlyphForCodePoint(ch.codePointAt(0))) {
        res.warnings.push(`The character "${ch}" in "${t}" is not in the embedded font. Please check the output.`);
        return;
      }
    }
  };

  const stampJobs = [];
  const drawStamp = (page, ax, ay, boxH, size, pageIndex) => { stampJobs.push({ page, ax, ay, boxH, size, pageIndex }); };
  const drawStampNow = ({ page, ax, ay, boxH, size, pageIndex }) => {
    const wPt = (Number(settings.stampWidthMm) || 40) * 72 / 25.4;
    const sc = wPt / stampImg.width;
    const hPt = stampImg.height * sc;
    let x = ax;
    const ppSize = Math.max(8, Math.min(12, size || 10));
    if (profile.pp) {
      const t = 'p.p.';
      page.drawText(t, { x, y: ay + (boxH ? boxH / 2 - ppSize / 3 : 0), size: ppSize, font, color: black });
      res.marks.push({ page: pageIndex, x, y: ay, w: font.widthOfTextAtSize(t, ppSize), h: ppSize, label: 'p.p.' });
      x += font.widthOfTextAtSize(t, ppSize) + 4;
    }
    const { width: pw, height: ph } = page.getSize();
    const mb = page.getMediaBox();
    x = Math.min(Math.max(x, mb.x + 5), mb.x + pw - wPt - 5);
    const clampY = (v) => Math.min(Math.max(v, mb.y + 5), mb.y + ph - hPt - 5);
    let y;
    if (boxH) {
      y = clampY(ay + boxH / 2 - hPt / 2);
    } else {
      // free position: choose the variant that covers the least other text
      const sz = size || 10;
      const cands = [ay + sz * 0.35 - hPt / 2, ay - hPt * 0.2, ay + sz * 1.1 - hPt, ay - hPt * 0.6, ay + sz * 1.6 - hPt].map(clampY);
      const others = ((textRes.boxes || [])[pageIndex] || [])
        .concat(res.marks.filter((m) => m.page === pageIndex && m.label !== 'STAMP' && m.label !== 'p.p.'));
      const overlap = (yy) => others.reduce((acc, b) => {
        const ox = Math.min(x + wPt, b.x + b.w) - Math.max(x, b.x);
        const oy = Math.min(yy + hPt, b.y + b.h) - Math.max(yy, b.y);
        return acc + (ox > 0 && oy > 0 ? ox * oy : 0);
      }, 0);
      let best = cands[0]; let bestScore = overlap(best);
      for (const c of cands.slice(1)) { const sc2 = overlap(c); if (sc2 < bestScore - 1) { best = c; bestScore = sc2; } }
      y = best;
    }
    page.drawImage(stampImg, { x, y, width: wPt, height: hPt });
    res.marks.push({ page: pageIndex, x, y, w: wPt, h: hPt, label: 'STAMP' });
  };

  const fitText = (t, size, avail) => {
    let s = size;
    const w = font.widthOfTextAtSize(t, s);
    if (w > avail && avail > 0) s = Math.max(6, (s * avail) / w);
    if (font.widthOfTextAtSize(t, s) > avail + 1) res.warnings.push(`"${t}" may be too long for its place. Please check.`);
    return s;
  };

  const pendingOut = [];
  const drawCross = (page, x, y, w, size, pageIndex) => {
    const s = Math.max(7, size || 10);
    const cw = font.widthOfTextAtSize('X', s);
    const cx = x + Math.max(0, (w - cw) / 2);
    page.drawText('X', { x: cx, y, size: s, font, color: black });
    res.marks.push({ page: pageIndex, x: cx, y: y - s * 0.2, w: cw, h: s * 1.1, label: 'X' });
  };

  // 10a. page text anchors (and pending anchors from phase 1)
  // Anchors on one line that are only separated by spaces or punctuation ("#PLACE#, #DATE#")
  // are written as one text, so a long value does not have to fit into the width of its anchor.
  const textAnchors = toWrite.filter((x) => x.source === 'text' && !x.fromPending);
  for (const a of textAnchors) {
    pages[a.page].drawRectangle({ x: a.x - 0.6, y: a.y - a.size * 0.04, width: a.w + 1.2, height: a.size * 0.86, color: rgb(1, 1, 1) });
  }
  const runs = [];
  const byLine = new Map();
  for (const a of textAnchors.filter((x) => !x.filled && x.key !== 'STAMP' && x.key !== 'X')) {
    if (!byLine.has(a.line)) byLine.set(a.line, []);
    byLine.get(a.line).push(a);
  }
  for (const list of byLine.values()) {
    list.sort((p, q) => p.start - q.start);
    let run = [list[0]];
    for (let i = 1; i < list.length; i++) {
      const prev = run[run.length - 1]; const cur = list[i];
      const between = cur.lineStr.slice(prev.end, cur.start);
      if (/^[\s,;:.\/\-–]{0,4}$/.test(between)) run.push(cur); else { runs.push(run); run = [cur]; }
    }
    runs.push(run);
  }
  for (const run of runs) {
    const first = run[0]; const last = run[run.length - 1];
    const page = pages[first.page];
    let t = '';
    run.forEach((a, i) => { if (i > 0) t += run[i - 1].lineStr.slice(run[i - 1].end, a.start); t += a.value.text; });
    if (run.length > 1) { // cover the separators between the anchors too
      page.drawRectangle({ x: first.x - 0.6, y: first.y - first.size * 0.04, width: last.x + last.w - first.x + 1.2, height: first.size * 0.86, color: rgb(1, 1, 1) });
    }
    let right = last.right;
    if (last.trail) {
      page.drawRectangle({ x: last.x + last.w, y: last.y - last.size * 0.04, width: last.trailEnd - last.x - last.w + 0.8, height: last.size * 0.86, color: rgb(1, 1, 1) });
      t += last.trail;
      right = last.rightAfterTrail;
    }
    checkGlyphs(t);
    const size = fitText(t, first.size, right - first.x - 2);
    page.drawText(t, { x: first.x, y: first.y, size, font, color: black });
    res.marks.push({ page: first.page, x: first.x, y: first.y - size * 0.2, w: font.widthOfTextAtSize(t, size), h: size * 1.1, label: run.map((a) => a.key).join('+') });
  }
  for (const a of textAnchors.filter((x) => !x.filled && x.key === 'STAMP')) drawStamp(pages[a.page], a.x, a.y, 0, a.size, a.page);
  // crosses: one X in the middle of the place where the anchor was
  for (const a of textAnchors.filter((x) => !x.filled && x.key === 'X')) drawCross(pages[a.page], a.x, a.y, a.w, a.size, a.page);

  // pending anchors from phase 1
  for (const a of toWrite.filter((x) => x.fromPending)) {
    const page = pages[a.page];
    if (!page || a.filled) continue;
    if (a.key === 'STAMP') { drawStamp(page, a.x, a.y, a.h || 0, a.size, a.page); continue; }
    const t = a.value.text;
    checkGlyphs(t);
    if (a.h) { // pending anchor from a field or annotation: box
      const size = fitText(t, Math.min(a.size || 10, a.h * 0.8 || 10), a.w - 4);
      const y = a.boxTop ? a.y + a.h - size * 1.05 : a.y + (a.h - size) / 2 + size * 0.2;
      page.drawText(t, { x: a.x + 2, y, size, font, color: black });
      res.marks.push({ page: a.page, x: a.x + 2, y, w: font.widthOfTextAtSize(t, size), h: size, label: a.key });
    } else if (a.key === 'X') {
      drawCross(page, a.x, a.y, a.w, a.size, a.page);
    } else {
      const size = fitText(t, a.size, a.right - a.x - 2);
      page.drawText(t, { x: a.x, y: a.y, size, font, color: black });
      res.marks.push({ page: a.page, x: a.x, y: a.y - size * 0.2, w: font.widthOfTextAtSize(t, size), h: size * 1.1, label: a.key });
    }
  }
  for (const a of toKeep.filter((x) => x.source === 'text')) {
    const page = pages[a.page];
    page.drawRectangle({ x: a.x - 0.6, y: a.y - a.size * 0.04, width: a.w + 1.2, height: a.size * 0.86, color: rgb(1, 1, 1) });
    pendingOut.push({ key: a.key, mods: a.mods, tag: a.tag, filled: a.filled, source: 'text', page: a.page, x: a.x, y: a.y, w: a.w, size: a.size, right: a.right });
    if (a.trail) res.warnings.push(`"${a.trail}" after ${a.raw} stays in place. Please check the departure part later.`);
  }

  // 10b. annotations: rewrite the text without anchors, then remove the annotation
  const annotGroups = new Map();
  for (const a of [...toWrite, ...toKeep].filter((x) => x.source === 'annot' && !x.fromPending)) {
    if (!annotGroups.has(a.annotRef)) annotGroups.set(a.annotRef, []);
    annotGroups.get(a.annotRef).push(a);
  }
  for (const [ref, list] of annotGroups) {
    const a0 = list[0];
    const page = pages[a0.page];
    let text = a0.annotText;
    let stampHere = false;
    const keepHere = [];
    // replace each anchor in the text
    text = replaceAnchors(text, (raw, p) => {
      const a = list.find((x) => x.raw === raw && !x.used) || list.find((x) => x.raw === raw);
      if (a) a.used = true;
      if (!a || !ANCHORS[p.key]) return raw;
      if (toKeep.includes(a)) { keepHere.push(a); return ''; }
      if (a.filled) return '';
      if (a.key === 'STAMP') { stampHere = true; return ''; }
      return a.value.text;
    });
    // remove the annotation
    const annots = page.node.Annots();
    for (let i = 0; i < annots.size(); i++) {
      if (annots.get(i).toString() === ref) { annots.remove(i); break; }
    }
    const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
    const size = a0.size;
    if (list.every((x) => x.key === 'X') && lines.filter(Boolean).join('') === 'X') {
      // a text box that only marks a checkbox: one X in its middle
      drawCross(page, a0.x + 2, a0.y + a0.h - size * 1.05, Math.min(a0.w - 4, font.widthOfTextAtSize('#X#', size)), size, a0.page);
      continue;
    }
    lines.forEach((line, li) => {
      if (!line) return;
      checkGlyphs(line);
      const s = fitText(line, size, page.getMediaBox().x + page.getWidth() - 30 - a0.x);
      const y = a0.y + a0.h - s * 1.05 - li * size * 1.2;
      page.drawText(line, { x: a0.x + 2, y, size: s, font, color: black });
      res.marks.push({ page: a0.page, x: a0.x + 2, y, w: font.widthOfTextAtSize(line, s), h: s, label: list.map((x) => x.key).join('+') });
    });
    if (stampHere) drawStamp(page, a0.x, a0.y, a0.h, size, a0.page);
    for (const k of keepHere) pendingOut.push({ key: k.key, mods: k.mods, tag: k.tag, source: 'box', boxTop: true, page: k.page, x: k.x, y: k.y, w: k.w, h: k.h, size: k.size });
  }

  // 10c. form fields: replace anchors inside the field value
  let form = null;
  try { form = doc.getForm(); } catch (e) { form = null; }
  const fieldGroups = new Map();
  for (const a of [...toWrite, ...toKeep].filter((x) => x.source === 'field' && !x.fromPending)) {
    if (a.widget !== 0) { // stamps need every widget; text is set once per field
      if (a.key === 'STAMP' && !a.filled && toWrite.includes(a)) drawStamp(pages[a.page], a.x, a.y, a.h, a.size, a.page);
      if (toKeep.includes(a)) pendingOut.push({ key: a.key, mods: a.mods, tag: a.tag, source: 'box', page: a.page, x: a.x, y: a.y, w: a.w, h: a.h, size: a.size });
      continue;
    }
    if (!fieldGroups.has(a.fieldName)) fieldGroups.set(a.fieldName, []);
    fieldGroups.get(a.fieldName).push(a);
  }
  for (const [name, list] of fieldGroups) {
    const field = form.getTextField(name);
    const a0 = list[0];
    let val = replaceAnchors(a0.fieldValue, (raw) => {
      const a = list.find((x) => x.raw === raw && !x.used) || list.find((x) => x.raw === raw);
      if (a) a.used = true;
      if (!a) return raw;
      if (toKeep.includes(a)) {
        pendingOut.push({ key: a.key, mods: a.mods, tag: a.tag, source: 'box', page: a.page, x: a.x, y: a.y, w: a.w, h: a.h, size: a.size });
        return '';
      }
      if (a.filled) return '';
      if (a.key === 'STAMP') { drawStamp(pages[a.page], a.x, a.y, a.h, a.size, a.page); return ''; }
      return a.value.text;
    }).replace(/\s{2,}/g, ' ').trim();
    checkGlyphs(val);
    try {
      const max = field.getMaxLength();
      if (max && val.length > max) { field.setMaxLength(undefined); res.warnings.push(`Field "${name}" was too short for "${val}". Limit removed.`); }
      field.setText(val);
      if (val === 'X' && list.every((x) => x.key === 'X')) { // a text field used as a checkbox
        field.setAlignment(TextAlignment.Center);
        field.setFontSize(Math.max(7, Math.min(12, a0.h * 0.75)));
      } else if (a0.size && val) {
        const w = font.widthOfTextAtSize(val, a0.size);
        if (w > a0.w - 4) field.setFontSize(Math.max(6, (a0.size * (a0.w - 4)) / w)); else if (a0.tiny) field.setFontSize(a0.size);
      }
    } catch (e) {
      res.warnings.push(`Could not write into field "${name}": ${e.message}`);
    }
    if (val) res.marks.push({ page: a0.page, x: a0.x, y: a0.y, w: a0.w, h: a0.h, label: list.map((x) => x.key).join('+') });
  }

  // 11. Flatten form, store metadata, lock
  if (form) {
    try { form.updateFieldAppearances(font); } catch (e) { res.warnings.push('Could not update form field appearance: ' + e.message); }
    try { form.flatten({ updateFieldAppearances: false }); } catch (e) { res.warnings.push('Could not flatten the form fields: ' + e.message); }
  }
  for (const job of stampJobs) drawStampNow(job);

  const history = (toolData.history || []).concat([{ tool: TOOL_VERSION, on: today }]);
  if (pendingOut.length) {
    res.phase = 'arrival-done';
    writeToolData(doc, { v: 1, pending: { anchors: pendingOut }, history });
  } else {
    res.phase = mode === 'phase2' ? 'departure-done' : 'done';
    writeToolData(doc, { v: 1, done: { on: today }, history });
  }
  doc.setProducer(`Exchange Confirmation Tool ${TOOL_VERSION}`);

  if (env.signer) {
    const time = env.signTime || new Date();
    addSignaturePlaceholder(doc, {
      signatureLength: 16384, time, name: env.signer.info.name,
      reason: res.phase === 'arrival-done' ? 'Confirmation of arrival' : (mode === 'phase2' || record.requestType === 'departure' ? 'Confirmation of departure / stay' : (record.requestType === 'both' ? 'Confirmation of stay' : 'Confirmation of arrival')),
      location: settings.place || '', contact: settings.contact || '',
      certify: settings.lock === false ? 0 : 2,
    });
    const unsigned = await doc.save({ useObjectStreams: false });
    const signer = new P12Signer(Buffer.from(env.signer.p12), { passphrase: env.signer.passphrase });
    const sp = typeof signpdf.sign === 'function' ? signpdf : signpdf.default;
    const signed = await sp.sign(Buffer.from(unsigned), signer, time);
    res.output = new Uint8Array(signed.buffer, signed.byteOffset, signed.length);
    res.signed = true;
    res.status = res.warnings.length ? 'warning' : 'ok';
    return res;
  }
  if (settings.lock !== false) {
    if (!settings.ownerPassword) {
      res.status = 'error';
      res.staffErrors.push('Settings: no owner password set. The PDF cannot be locked.');
      return res;
    }
    // the pdf-lib fork does not encrypt the strings of the Info dictionary correctly: leave it empty
    const info = doc.getInfoDict();
    for (const k of info.keys()) info.delete(k);
    doc.encrypt({
      ownerPassword: settings.ownerPassword,
      userPassword: '',
      permissions: {
        printing: 'highResolution', modifying: false, copying: true, annotating: false,
        fillingForms: false, contentAccessibility: true, documentAssembly: false,
      },
    });
  }
  res.output = await doc.save({ useObjectStreams: false });
  res.status = res.warnings.length ? 'warning' : 'ok';
  return res;
}

/**
 * Start of the semester of a stay, from the web form values.
 * semester: "Winter semester" | "Summer semester" | "Academic year"; acadYear: "2026/27".
 * settings.winterStart / summerStart: "MM-DD" (e.g. "10-01", "04-01"). Returns ISO date or null.
 */
export function semesterStart(semester, acadYear, settings) {
  const m = /(\d{4})/.exec(String(acadYear || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const sem = String(semester || '').toLowerCase();
  const mmdd = (v) => (/^\d{2}-\d{2}$/.test(String(v || '')) ? v : null);
  if (/year|jahr/.test(sem)) return mmdd(settings.winterStart) ? `${y}-${settings.winterStart}` : null;
  if (/summer|sommer/.test(sem)) return mmdd(settings.summerStart) ? `${y + 1}-${settings.summerStart}` : null;
  if (/winter/.test(sem)) return mmdd(settings.winterStart) ? `${y}-${settings.winterStart}` : null;
  return null;
}

/** Last day of the stay's semester (day before the next semester starts), or null. */
export function semesterEnd(semester, acadYear, settings) {
  const m = /(\d{4})/.exec(String(acadYear || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const sem = String(semester || '').toLowerCase();
  let next = null;
  if (/winter/.test(sem) && !/year|jahr/.test(sem)) next = `${y + 1}-${settings.summerStart}`;
  else if (/summer|sommer|year|jahr/.test(sem)) next = `${y + 1}-${settings.winterStart}`;
  if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next)) return null;
  const d = new Date(`${next}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function atobPoly(b64) {
  if (typeof atob === 'function') return atob(b64);
  return Buffer.from(b64, 'base64').toString('binary');
}

export function outputName(record, phase) {
  const TR = { 'Ł': 'L', 'ł': 'l', 'Ø': 'O', 'ø': 'o', 'Đ': 'D', 'đ': 'd', 'ß': 'ss', 'Æ': 'AE', 'æ': 'ae', 'Œ': 'OE', 'œ': 'oe', 'Þ': 'Th', 'þ': 'th', 'ı': 'i', 'Ħ': 'H', 'ħ': 'h' };
  const clean = (s) => String(s || '').replace(/[ŁłØøĐđßÆæŒœÞþıĦħ]/g, (c) => TR[c]).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_|_$/g, '');
  const kind = phase === 'arrival-done' ? 'Arrival' : (record.requestType === 'arrival' ? 'Arrival' : (record.requestType === 'departure' ? 'Departure' : 'Stay'));
  return `${clean(record.lastName) || 'Unknown'}_${clean(record.firstName)}_${kind}_signed.pdf`;
}

// ---------------------------------------------------------------------------
// Automatic check: first activity (arrival) and exam list (departure)
// ---------------------------------------------------------------------------
/** Departments of TUM CIT that use this process. */
export const DEPARTMENTS = { informatics: 'Informatics', mathematics: 'Mathematics', ece: 'Electrical and Computer Engineering' };

/** First academic activity at the host university: every choice of the web form is accepted as given. */
export const FIRST_ACTIVITIES = {
  orientation: 'Orientation / welcome days',
  language: 'Language course',
  welcome: 'Information or welcome event of the department',
  studentcard: 'Picking up the student card',
  enrolment: 'Enrolment appointment',
  office: 'Meeting with the International Office or the exchange coordinator',
  lecture: 'First lecture, exercise or course',
  research: 'Start at a chair or research group (e.g. thesis)',
};
const FIRST_ACTIVITY_OLD = ['orientation week', 'information / welcome event', 'first lecture or course'];
export const LAST_ACTIVITIES = {
  exam: 'Last exam in the regular exam period',
  seminar: 'Submission of a seminar or project paper',
  thesis: 'Submission of thesis',
  course: 'Last lecture or course',
  other: 'Other',
};
const low = (v) => String(v ?? '').trim().toLowerCase();
export function acceptedFirstActivity(v) {
  const t = low(v);
  return !!t && (Object.keys(FIRST_ACTIVITIES).includes(t) || Object.values(FIRST_ACTIVITIES).some((l) => l.toLowerCase() === t) || FIRST_ACTIVITY_OLD.includes(t));
}
export function lastActivityKind(v) {
  const t = low(v);
  for (const [k, l] of Object.entries(LAST_ACTIVITIES)) if (t === k || t === l.toLowerCase()) return k;
  return t ? 'other' : '';
}

const plainText = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[łŁ]/g, 'l').replace(/[øØ]/g, 'o').toLowerCase();

/** All dates in an OCR text (dd.mm.yyyy, dd/mm/yyyy, yyyy-mm-dd) as ISO strings. */
export function datesInText(text) {
  const out = [];
  // typical OCR slips inside dates: O for 0, l / I / | for 1
  const t = String(text || '').replace(/[,;]/g, '.')
    .replace(/[\dOoIl|]{1,2}\s?\.\s?[\dOoIl|]{1,2}\s?\.\s?[\dOoIl|]{4}|[\dOoIl|]{4}\s?\.\s?[\dOoIl|]{4}/g, (x) => (/\d/.test(x) ? x.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1') : x));
  const add = (y, m, d) => {
    y = +y; m = +m; d = +d;
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1) return;
    out.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  };
  let m;
  const re1 = /\b(\d{1,2})\s?[./]\s?(\d{1,2})\s?[./]\s?(\d{4})\b/g;
  while ((m = re1.exec(t))) add(m[3], m[2], m[1]);
  const re2 = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = re2.exec(t))) add(m[1], m[2], m[3]);
  // a lost dot between day and month (OCR), e.g. "2711.2026" for 27.11.2026: four digits are unambiguous
  const re3 = /(?:^|[^\d.])(\d{2})(\d{2})\s?[./]\s?(\d{4})\b/g;
  while ((m = re3.exec(t))) add(m[3], m[2], m[1]);
  return out;
}

// Retakes: a retake is never the last academic activity. Signs of a retake:
// a word on the line of the exam, or an exam date in the retake period.
// Rule (TUM variant A, CIT Informatics/Mathematics): the retake period starts on the Monday two weeks before
// the first lecture day of the next semester and ends on the Saturday of the first lecture week.
// Checked: lectures 13.04.2026 -> retakes 30.03.-18.04.2026; 12.10.2026 -> 28.09.-17.10.2026; 12.04.2027 -> 29.03.-17.04.2027.
// The lecture start itself is set every year by the TUM president's circular (it depends on Easter etc.).
export const KNOWN_LECTURE_STARTS = ['2025-10-13', '2026-04-13', '2026-10-12', '2027-04-12'];
const RETAKE_WORDS = /wiederhol|retake|re-take|resit|re-sit|repeat|nachhol|nachpr[uü]f|zweittermin|zweitversuch|2\s?\.?\s?(termin|versuch|attempt|pr[uü]fung)|second\s+(attempt|exam|date|sitting)|2nd\s+(attempt|exam|sitting)/i;
// Only for semesters whose lecture start is not known yet (MM-DD, from this day to 30 April / 31 October):
export const RETAKE_DEFAULTS = { winterRetakeFrom: '03-29', summerRetakeFrom: '09-28' };
const isoDay = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
export function lectureStarts(settings = {}) {
  const extra = Array.isArray(settings.lectureStarts) ? settings.lectureStarts : String(settings.lectureStarts || '').split(/[\s,;]+/);
  return [...new Set([...KNOWN_LECTURE_STARTS, ...extra.map((x) => parseDate(x) || '').filter(Boolean)])].sort();
}
/** Is this exam date in a retake period? Returns true/false; uses the MM-DD fallback when the next lecture start is not known. */
export function inRetakePeriod(iso, settings = {}) {
  const d = isoDay(iso);
  const next = lectureStarts(settings).find((l) => isoDay(l) + 5 >= d);
  if (next && isoDay(next) - d <= 200) return d >= isoDay(next) - 14;
  // just after a known lecture start: lectures and regular exams of that semester, no retake period
  const prev = lectureStarts(settings).filter((l) => isoDay(l) <= d).pop();
  if (prev && d - isoDay(prev) <= 120) return false;
  const md = iso.slice(5);
  const w = settings.winterRetakeFrom || RETAKE_DEFAULTS.winterRetakeFrom;
  const sm = settings.summerRetakeFrom || RETAKE_DEFAULTS.summerRetakeFrom;
  return (md >= w && md <= '04-30') || (md >= sm && md <= '10-31');
}
/** Retake period that belongs to a lecture start (for display). */
export function retakePeriodFor(lectureStart) {
  const d = isoDay(lectureStart);
  const iso = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  return { from: iso(d - 14), to: iso(d + 5) };
}

/** Exam lines of an OCR text: each date with the words of its line and the retake signs. */
export function examLines(text, settings = {}) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const dates = datesInText(line);
    const word = RETAKE_WORDS.test(plainText(line));
    // a retake word on a line whose date could not be read: still a sign of a retake
    if (!dates.length) { if (word && /\d/.test(line)) out.push({ date: '', line: line.trim(), retakeWord: true, retakePeriod: false }); continue; }
    for (const d of dates) out.push({ date: d, line: line.trim(), retakeWord: word, retakePeriod: inRetakePeriod(d, settings) });
  }
  return out;
}

/**
 * Check the text of the exam list screenshot (from OCR) against the web form.
 * Returns { verified, nameFound, lastExam, lastRegular, retakes, dates, notes }.
 * verified: the family name is on it, no sign of a retake, and the last exam date fits the departure date:
 *  - last activity "exam": the last exam date is the departure date
 *  - other last activities: no exam after the departure date
 */
export function verifyExamList(text, record, today, settings = {}) {
  const notes = [];
  const words = plainText(text).split(/[^a-z0-9]+/).filter(Boolean);
  const nameWords = plainText(record.lastName).split(/[^a-z]+/).filter((w) => w.length >= 2);
  const found = (w) => words.some((x) => x === w || (w.length >= 5 && Math.abs(x.length - w.length) <= 1 && editDistance(x, w) <= 1));
  const nameFound = nameWords.length > 0 && nameWords.every(found);
  if (record.lastName && !nameFound) notes.push(`Family name "${record.lastName}" not found on the exam list.`);
  const dep = record.departure || '';
  const lower = record.arrival ? addDaysISO(record.arrival, -200) : '2000-01-01';
  const all = examLines(text, settings);
  const undated = all.filter((l) => !l.date);
  const lines = all.filter((l) => l.date && l.date >= lower && (!today || l.date <= today));
  const dates = [...new Set(lines.map((l) => l.date))].sort();
  // an exam that is still to come: then the stay is not over, whatever the web form says
  const later = today ? [...new Set(all.filter((l) => l.date && l.date > today && l.date <= addDaysISO(today, 200)).map((l) => l.date))].sort() : [];
  if (later.length) notes.push(`The exam list also has a date in the future: ${later.map(fmtDate).join(', ')}. If this is an exam, the stay is not over yet. Please check it.`);
  const retakes = [...lines.filter((l) => l.retakeWord || l.retakePeriod), ...undated];
  const regular = [...new Set(lines.filter((l) => !l.retakeWord && !l.retakePeriod).map((l) => l.date))].sort();
  const lastExam = dates.length ? dates[dates.length - 1] : '';
  const lastRegular = regular.length ? regular[regular.length - 1] : '';
  // Electrical and Computer Engineering (module codes EI…): retakes are held with the regular exams of the
  // following semester, so the date cannot show them. If the last regular exam is such a module: check by hand.
  const eiLast = lastRegular && lines.some((l) => l.date === lastRegular && /\bEI\s?\d{3,5}/i.test(l.line));
  if (eiLast) notes.push(`Last exam on ${fmtDate(lastRegular)} is an Electrical and Computer Engineering module (EI…): a retake cannot be seen from its date. Please check it.`);
  for (const r of retakes) {
    notes.push(`Possible retake ${r.date ? `on ${fmtDate(r.date)}` : '(date not readable)'} (${r.retakeWord ? 'marked as retake' : 'in the retake period'}): "${r.line.slice(0, 80)}". A retake is not the last academic activity.`);
  }
  let dateOk = false;
  const kind = lastActivityKind(record.lastActivity);
  if (!dates.length) notes.push('No exam date found on the exam list.');
  else if (!dep) notes.push(lastRegular ? `Last regular exam on the list: ${fmtDate(lastRegular)}.` : 'No departure date in the web form.');
  else if (kind === 'exam') {
    dateOk = lastRegular === dep;
    if (!dateOk) notes.push(`Last regular exam on the list: ${lastRegular ? fmtDate(lastRegular) : '–'}. Departure date in the web form: ${fmtDate(dep)}. They should be the same.`);
  } else {
    dateOk = lastExam <= dep;
    if (!dateOk) notes.push(`Exam on ${fmtDate(lastExam)} is after the departure date ${fmtDate(dep)}.`);
  }
  return { verified: nameFound && dateOk && retakes.length === 0 && !eiLast && !later.length, later, nameFound, lastExam, lastRegular, retakes, eiLast, dates, notes };
}
function addDaysISO(iso, n) { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

/**
 * Can this result be marked as checked without a person?
 * Only when the tool found nothing to note, and:
 *  - arrival (or the arrival part): the first activity is one of the choices of the web form
 *  - departure / stay (or the departure part): the last activity is not "Other" and the exam list was verified
 */
export function autoCheck(record, res, exam) {
  const why = []; const missing = [];
  if (!res || res.status !== 'ok' || !res.output) return { auto: false, why, missing: ['The tool has notes or errors for this document.'] };
  const type = record.requestType;
  const needArrival = res.phase === 'arrival-done' || (res.phase === 'done' && (type === 'arrival' || type === 'both'));
  const needDeparture = res.phase === 'departure-done' || (res.phase === 'done' && (type === 'departure' || type === 'both'));
  if (needArrival) {
    if (acceptedFirstActivity(record.activityType)) why.push(`First activity: ${record.activityType}`);
    else missing.push('First activity is missing or not one of the choices.');
  }
  if (needDeparture) {
    const kind = lastActivityKind(record.lastActivity);
    // only an exam can be proven by the exam list; theses, seminars and courses are checked by a person
    if (kind !== 'exam') missing.push(`Last activity is "${record.lastActivity || 'missing'}": only "${LAST_ACTIVITIES.exam}" is checked automatically.`);
    if (!exam) missing.push('Exam list not read.');
    else if (!exam.verified) missing.push(...exam.notes);
    else why.push(`Exam list: name found, last exam ${fmtDate(exam.lastExam)}`);
  }
  if (!needArrival && !needDeparture) missing.push('Unknown request type.');
  return { auto: missing.length === 0, why, missing };
}
