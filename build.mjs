import { build } from 'esbuild';
import fs from 'fs';

const r = await build({
  entryPoints: ['src/app.js'], bundle: true, format: 'esm', minify: true, write: false,
  target: ['chrome109', 'edge109', 'firefox115', 'safari16'], legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning', platform: 'browser', inject: ['src/buffer-shim.js'],
});
let bundle = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const worker = fs.readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs').toString('base64');
const font = fs.readFileSync('fonts/LiberationSans-Regular.ttf').toString('base64');
let html = fs.readFileSync('src/template.html', 'utf8');
html = html.replace('/*WORKER*/', () => worker).replace('/*FONT*/', () => font).replace('/*BUNDLE*/', () => bundle);
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/confirmation-tool.html', html);
console.log('size MB', (html.length / 1e6).toFixed(2));
