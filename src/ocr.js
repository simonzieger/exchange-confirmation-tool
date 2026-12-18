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

/** Text of an image (Blob, File, canvas). */
export async function ocrText(source) {
  const w = await getWorker();
  const { data } = await w.recognize(source);
  return data.text || '';
}
