// Create an AcroForm test PDF and a "scan + Edge text boxes" test PDF.
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString } from '@cantoo/pdf-lib';
import fs from 'fs';
import { execFileSync } from 'child_process';

const OUT = process.argv[2];

// G) Fillable PDF. The student typed anchors into the fields.
{
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  const fb = await d.embedFont(StandardFonts.HelveticaBold);
  p.drawText('EXAMPLE UNIVERSITY', { x: 50, y: 790, size: 12, font: fb });
  p.drawText('Confirmation of Arrival (fillable form)', { x: 50, y: 765, size: 16, font: fb });
  const form = d.getForm();
  const rows = [
    ['Name of the student', 'name', '#FIRSTNAME# #LASTNAME#'],
    ['Student number', 'sid', '#STUDENTID#'],
    ['Home institution', 'home', '#HOMEUNI#'],
    ['Country', 'country', '#COUNTRY#'],
    ['Host institution', 'host', '#HOSTUNI#'],
    ['Date of arrival', 'arr', '#ARRIVAL#'],
    ['Study programme', 'prog', ''], // empty field without anchor -> warning
    ['Date', 'date', '#DATE#'],
    ['Stamp / signature', 'stamp', '#STAMP#'],
  ];
  let y = 710;
  for (const [label, name, val] of rows) {
    p.drawText(label, { x: 50, y: y + 6, size: 10, font: f });
    const tf = form.createTextField(name);
    tf.setText(val);
    const h = name === 'stamp' ? 70 : 20;
    tf.addToPage(p, { x: 220, y: y - (h - 20), width: 300, height: h, font: f });
    y -= name === 'stamp' ? 100 : 40;
  }
  fs.writeFileSync(`${OUT}/G_acroform_arrival.pdf`, await d.save());
}

// H) "Scanned" form (image only) with anchors added as FreeText annotations (like Edge "Add text")
{
  execFileSync('pdftoppm', ['-r', '110', '-png', '-singlefile', `${OUT}/F_word_empty.pdf`, `${OUT}/scan`]);
  const png = fs.readFileSync(`${OUT}/scan.png`);
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  const img = await d.embedPng(png);
  p.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  // Find positions roughly from the rendered table: we place boxes at fixed spots
  const boxes = [
    ['#FULLNAME#', 200, 682],
    ['#ARRIVAL#', 200, 668],
    ['#DATE#', 100, 629],
    ['#STAMP#', 130, 603],
    ['#HOMEUNI#', 330, 540], // extra, below the table
  ];
  const annots = d.context.obj([]);
  for (const [text, x, y] of boxes) {
    const dict = d.context.obj({
      Type: 'Annot', Subtype: 'FreeText', Rect: [x, y, x + 120, y + 14],
      Contents: PDFString.of(text), DA: PDFString.of('0 0 0 rg /Helv 11 Tf'), F: 4,
    });
    annots.push(d.context.register(dict));
  }
  p.node.set(PDFName.of('Annots'), annots);
  fs.writeFileSync(`${OUT}/H_scan_with_textboxes.pdf`, await d.save());
}
console.log('ok');
