import { marked } from 'marked';
import fs from 'fs';
const md = fs.readFileSync('docs/student-guide.md', 'utf8');
const body = marked.parse(md).replace(/<li>\[ \] /g, '<li>☐ ');
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Student guide – anchors</title>
<style>body{font:15px/1.55 "Segoe UI",Arial,sans-serif;max-width:860px;margin:30px auto;padding:0 20px;color:#1d2530}
h1{color:#14519a;font-size:24px}h2{color:#14519a;font-size:19px;margin-top:28px}h3{font-size:16px}
table{border-collapse:collapse;margin:8px 0 14px}th,td{border:1px solid #cfd6df;padding:5px 9px;text-align:left;vertical-align:top}th{background:#eef2f7}
code{background:#eef2f7;padding:1px 5px;border-radius:3px;font-size:14px}ul{padding-left:22px}</style></head><body>
<p style="background:#fff7e0;border:1px solid #f0d58a;padding:8px 12px;font-size:13px">Copy everything below this box into your web page (for example a Confluence page) (select all → copy → paste in the page editor).</p>
${body}</body></html>`;
fs.writeFileSync('docs/student-guide.html', html);
console.log('ok');
