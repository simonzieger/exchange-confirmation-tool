"""Create test documents (Word -> PDF via LibreOffice) and a sample stamp."""
import os, subprocess, sys
from docx import Document
from docx.shared import Pt, Cm
from PIL import Image, ImageDraw, ImageFont

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)


def doc_with(title, rows, note=None, footer_rows=None):
    d = Document()
    st = d.styles['Normal']; st.font.name = 'Arial'; st.font.size = Pt(11)
    for s in d.sections:
        s.left_margin = s.right_margin = Cm(2.2)
    d.add_paragraph('EXAMPLE UNIVERSITY – International Office').runs[0].bold = True
    h = d.add_paragraph(title); h.runs[0].bold = True; h.runs[0].font.size = Pt(16)
    if note:
        d.add_paragraph(note)
    t = d.add_table(rows=0, cols=2)
    t.style = 'Table Grid'
    for k, v in rows:
        r = t.add_row().cells
        r[0].text = k; r[1].text = v
        r[0].width = Cm(6); r[1].width = Cm(10)
    for block in (footer_rows or []):
        d.add_paragraph('')
        for line in block:
            d.add_paragraph(line)
    return d


def save(d, name):
    p = os.path.join(OUT, name + '.docx')
    d.save(p)
    subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', OUT, p],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


# 1) Arrival form, all anchors, typed in Word and saved as PDF
save(doc_with('Confirmation of Arrival', [
    ('Name of student', '#FULLNAME#'),
    ('Student ID (home university)', '#HOMEID#'),
    ('Sending institution', '#HOMEUNI#'),
    ('Receiving institution', '#HOSTUNI#'),
    ('Erasmus code', '#ERASMUS#'),
    ('Date of arrival', '#ARRIVAL#'),
    ('Expected end of stay', '#EXPDEPARTURE#'),
], 'This is to certify that the student named below has arrived at our institution.',
    [['Name of signatory: #SIGNER#', 'Position: #POSITION#', 'Place, date: #PLACE#, #DATE#', '', 'Signature and stamp: #STAMP#']]),
    'A_word_arrival')

# 2) Arrival + departure in one document, split with :ARR / :DEP
save(doc_with('Confirmation of Stay (Arrival and Departure)', [
    ('Family name', '#LASTNAME#'),
    ('First name', '#FIRSTNAME#'),
    ('Home university', '#HOMEUNI#'),
    ('Host university', '#HOSTUNI#'),
], None, [
    ['PART 1 – ARRIVAL', 'The student arrived on: #ARRIVAL#', 'Date: #DATE:ARR#', 'Stamp and signature: #STAMP:ARR#', '', '', ''],
    ['PART 2 – DEPARTURE', 'The student left on: #DEPARTURE#', 'Date: #DATE:DEP#', 'Stamp and signature: #STAMP:DEP#'],
]), 'B_word_both_split')

# 3) One signature for the whole stay (from ... to ...)
save(doc_with('Confirmation of Stay', [
    ('Name', '#FULLNAME#'),
    ('Home university', '#HOMEUNI#'),
    ('Period of stay', 'from #ARRIVAL# to #DEPARTURE#'),
], None, [['Date: #DATE#', 'Signature and stamp: #STAMP#']]), 'C_word_both_single')

# 4) Student already typed his name; FILLED is used correctly; also one duplicate trap
save(doc_with('Certificate of Attendance', [
    ('Name', 'Jan Kowalski #FULLNAME:FILLED#'),
    ('Home university', '#HOMEUNI#'),
    ('Arrival', '#ARRIVAL#'),
], None, [['#PLACE#, #DATE#', 'Signature: #SIGNATURE#']]), 'D_word_filled')

# 5) Broken: typo, missing closing #, no stamp anchor
save(doc_with('Confirmation of Arrival', [
    ('Name', '#LASNAME# #FIRSTNAME#'),
    ('Arrival', '#ARRIVAL'),
], None, [['Date: #DATE#']]), 'E_word_broken')

# 6) No anchors at all
save(doc_with('Confirmation of Arrival', [('Name', ''), ('Arrival', '')], None, [['Date:', 'Signature:']]), 'F_word_empty')

# 7) Checkboxes: the student types #X# instead of the empty box that applies
save(doc_with('Confirmation of Arrival', [
    ('Name of student', '#FULLNAME#'),
    ('Sending institution', '#HOMEUNI#'),
    ('Type of mobility', '#X# Studies      \u2610 Traineeship'),
    ('Language course attended', '\u2610 yes      #X# no'),
    ('Date of arrival', '#ARRIVAL#'),
], None, [['Place, date: #PLACE#, #DATE#', '', 'Signature and stamp: #STAMP#']]), 'I_word_checkboxes')

# 8) Two parts with a checkbox in the departure part (#X:DEP#)
save(doc_with('Confirmation of Stay (Arrival and Departure)', [
    ('Name of student', '#FULLNAME#'),
    ('Home university', '#HOMEUNI#'),
], None, [
    ['PART 1 – ARRIVAL', 'Type of mobility: #X:ARR# Studies   \u2610 Traineeship', 'The student arrived on: #ARRIVAL#', 'Date: #DATE:ARR#', 'Stamp and signature: #STAMP:ARR#', '', ''],
    ['PART 2 – DEPARTURE', 'All exams taken: #X:DEP# yes   \u2610 no', 'The student left on: #DEPARTURE#', 'Date: #DATE:DEP#', 'Stamp and signature: #STAMP:DEP#'],
]), 'K_word_checkbox_split')

# sample stamp with signature (clearly marked as SAMPLE)
W, H = 520, 300
img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
dr = ImageDraw.Draw(img)
blue = (30, 60, 160, 230)
dr.ellipse((10, 10, 290, 290), outline=blue, width=8)
dr.ellipse((40, 40, 260, 260), outline=blue, width=3)
try:
    f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 34)
    f2 = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 22)
except Exception:
    f = f2 = None
dr.text((150, 120), 'SAMPLE', fill=blue, font=f, anchor='mm')
dr.text((150, 170), 'STAMP', fill=blue, font=f2, anchor='mm')
# fake signature scribble
import math
pts = [(230 + t * 2.6, 190 - 45 * math.sin(t / 9) * math.exp(-t / 160) - t * 0.25) for t in range(0, 105)]
dr.line(pts, fill=(10, 10, 60, 255), width=5, joint='curve')
img.save(os.path.join(OUT, 'sample_stamp.png'))
print('ok')
