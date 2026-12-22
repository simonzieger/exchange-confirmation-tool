// Offline OCR for the exam list screenshot. Tesseract (WebAssembly) and the English model are
// embedded in the HTML file; nothing is downloaded and nothing leaves the computer.
import { createWorker } from 'tesseract.js';

const b64ToBytes = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const blobUrl = (bytes, type) => URL.createObjectURL(new Blob([bytes], { type }));
const has = (v) => typeof v === 'string' && v.length > 100 && !v.startsWith('/*');

export const ocrAvailable = () => has(window.__OCR_WORKER_B64) && has(window.__OCR_CORE_B64) && has(window.__OCR_ENG_B64);

let workerP = null;
function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      // One worker script holds everything: a worker cannot load blob URLs of a file:// page.
      // 1. the model, answered from memory when the worker asks for it
      // 2. the Tesseract core (defines TesseractCore, so the worker does not load it)
      // 3. the tesseract.js worker
      const prelude = `const __OCR_ENG="${window.__OCR_ENG_B64}";`
        + 'const __ocrBytes=(b)=>{const s=atob(b);const u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);return u;};'
        + 'const __ocrFetch=self.fetch?self.fetch.bind(self):null;'
        + 'self.fetch=(u,o)=>/traineddata/.test(String(u))?Promise.resolve(new Response(__ocrBytes(__OCR_ENG))):__ocrFetch(u,o);\n';
      const dec = (b64) => new TextDecoder().decode(b64ToBytes(b64));
      const src = prelude + dec(window.__OCR_CORE_B64) + '\n;self.TesseractCore=self.TesseractCore||TesseractCore;\n' + dec(window.__OCR_WORKER_B64);
      const workerPath = blobUrl(new TextEncoder().encode(src), 'text/javascript');
      return createWorker('eng', 1, {
        workerPath, corePath: 'embedded.js', langPath: 'https://embedded.invalid/model', workerBlobURL: false, cacheMethod: 'none', gzip: true,
      });
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

/**
 * Prepare a screenshot for OCR:
 * - enlarge small text (Tesseract reads best with letters of about 20-30 px),
 * - grey scale,
 * - invert dark areas locally (white text on a coloured bar, e.g. the name in the TUMonline header),
 *   so that all text is dark on light.
 */
export async function prepareForOcr(source, opt = {}) {
  let img = source;
  if (source instanceof Blob) img = await createImageBitmap(source);
  const w0 = img.width; const h0 = img.height;
  // enlarge to about 4000 px width (tests: 3x for a 1366 px screenshot reads narrow digits best)
  const scale = opt.scale !== undefined ? opt.scale : Math.max(1, Math.min(3, 4100 / w0));
  const w = Math.round(w0 * scale); const h = Math.round(h0 * scale);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  const id = g.getImageData(0, 0, w, h); const d = id.data;
  const lum = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  // dark bars (rows that are mostly dark, e.g. the coloured header with the name): invert the whole row
  const dark = new Uint8Array(h);
  for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (lum[y * w + x] < 140) n++; dark[y] = n > w * 0.55 ? 1 : 0; }
  for (let y = 0; y < h; y++) {
    if (!dark[y]) continue;
    // background of the bar = brightest common value after inversion -> make it white
    const row = y * w;
    for (let x = 0; x < w; x++) lum[row + x] = 255 - lum[row + x];
  }
  // stretch every bar so that its background becomes white
  for (let y = 0; y < h;) {
    if (!dark[y]) { y++; continue; }
    let y2 = y; while (y2 < h && dark[y2]) y2++;
    const hist = new Uint32Array(256);
    for (let k = y * w; k < y2 * w; k++) hist[lum[k]]++;
    let bg = 255; let best = 0; for (let v = 0; v < 256; v++) if (hist[v] > best) { best = hist[v]; bg = v; }
    if (bg > 40) for (let k = y * w; k < y2 * w; k++) lum[k] = Math.min(255, (lum[k] * 255) / bg);
    y = y2;
  }
  for (let j = 0, k = 0; j < lum.length; j++, k += 4) { d[k] = d[k + 1] = d[k + 2] = lum[j]; d[k + 3] = 255; }
  g.putImageData(id, 0, 0);
  return cv;
}

/** Text of an image (Blob, File, canvas). */
export async function ocrText(source, opt = {}) {
  const w = await getWorker();
  if (opt.raw) return (await w.recognize(source)).data.text || '';
  // opt.scales: several reads at different sizes, texts joined (for tests)
  const scales = opt.scales || [opt.scale];
  const texts = [];
  for (const sc of scales) {
    let input = source;
    try { input = await prepareForOcr(source, { scale: sc }); } catch (e) { input = source; }
    texts.push((await w.recognize(input)).data.text || '');
  }
  return texts.join('\n');
}
