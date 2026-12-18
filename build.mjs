import { build } from 'esbuild';
import fs from 'fs';

const worker = fs.readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs').toString('base64');
const font = fs.readFileSync('fonts/LiberationSans-Regular.ttf').toString('base64');
// offline OCR for the exam list (staff tool and self-check)
const ocrWorker = fs.readFileSync('node_modules/tesseract.js/dist/worker.min.js').toString('base64');
const ocrCore = fs.readFileSync('node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js').toString('base64');
const ocrEng = fs.readFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz').toString('base64');
fs.mkdirSync('dist', { recursive: true });

// one self-contained HTML file per page: staff tool and student self-check
for (const [entry, template, out] of [
  ['src/app.js', 'src/template.html', 'dist/confirmation-tool.html'],
  ['src/check.js', 'src/check-template.html', 'dist/self-check.html'],
]) {
  const r = await build({
    entryPoints: [entry], bundle: true, format: 'esm', minify: true, write: false,
    target: ['chrome109', 'edge109', 'firefox115', 'safari16'], legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'warning', platform: 'browser', inject: ['src/buffer-shim.js'],
  });
  const bundle = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = fs.readFileSync(template, 'utf8')
    .replace('/*WORKER*/', () => worker).replace('/*FONT*/', () => font)
    .replace('/*OCRWORKER*/', () => ocrWorker).replace('/*OCRCORE*/', () => ocrCore).replace('/*OCRENG*/', () => ocrEng)
    .replace('/*BUNDLE*/', () => bundle);
  fs.writeFileSync(out, html);
  console.log(out, 'size MB', (html.length / 1e6).toFixed(2));
}
