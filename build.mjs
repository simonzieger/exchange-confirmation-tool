import { build } from 'esbuild';
import fs from 'fs';

const worker = fs.readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs').toString('base64');
const font = fs.readFileSync('fonts/LiberationSans-Regular.ttf').toString('base64');
// offline OCR for the exam list (staff tool and self-check)
const ocrWorker = fs.readFileSync('node_modules/tesseract.js/dist/worker.min.js').toString('base64');
const ocrCore = fs.readFileSync('node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js').toString('base64');
const ocrEng = fs.readFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz').toString('base64');
// interface font: Public Sans (SIL OFL 1.1), embedded so that the page works offline
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const uiFonts = [400, 600, 700].flatMap((w) => [['latin', LATIN], ['latin-ext', LATIN_EXT]].map(([sub, range]) =>
  `@font-face{font-family:'Public Sans';font-style:normal;font-weight:${w};font-display:block;src:url(data:font/woff2;base64,${fs.readFileSync(`fonts/ui/public-sans-${sub}-${w}-normal.woff2`).toString('base64')}) format('woff2');unicode-range:${range}}`)).join('\n');
const theme = fs.readFileSync('src/theme.css', 'utf8');
// practice mode: sample export, forms and screenshots
const practice = { config: JSON.parse(fs.readFileSync('practice/config.json', 'utf8')), files: {} };
for (const f of fs.readdirSync('practice').sort()) if (/\.(csv|pdf|png)$/.test(f)) practice.files[f] = fs.readFileSync(`practice/${f}`).toString('base64');
const practiceB64 = Buffer.from(JSON.stringify(practice)).toString('base64');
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
    .replace('/*UIFONTS*/', () => uiFonts).replace('/*THEME*/', () => theme).replace('/*PRACTICE*/', () => practiceB64).replace('/*WORKER*/', () => worker).replace('/*FONT*/', () => font)
    .replace('/*OCRWORKER*/', () => ocrWorker).replace('/*OCRCORE*/', () => ocrCore).replace('/*OCRENG*/', () => ocrEng)
    .replace('/*BUNDLE*/', () => bundle);
  fs.writeFileSync(out, html);
  console.log(out, 'size MB', (html.length / 1e6).toFixed(2));
}
