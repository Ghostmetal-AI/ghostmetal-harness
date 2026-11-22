import sys
from pathlib import Path
out=Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True)
from docx import Document
doc=Document(); doc.add_heading('Medical teaching example',0); doc.add_paragraph('DNA sample cohort 123.'); table=doc.add_table(rows=2,cols=2)
for cell,value in zip([c for r in table.rows for c in r.cells],['Gene','Primer','NEU1','ATCG']): cell.text=value
doc.save(out/'fixture.docx')
from pptx import Presentation
from pptx.util import Inches,Pt
deck=Presentation(); slide=deck.slides.add_slide(deck.slide_layouts[6])
for x,y,txt in [(1,1,'Medical signaling'),(1.4,1.1,'Overlap detected')]:
    shape=slide.shapes.add_textbox(Inches(x), Inches(y), Inches(4), Inches(1)); shape.text=txt; shape.text_frame.paragraphs[0].runs[0].font.size=Pt(10)
slide.notes_slide.notes_text_frame.text='Speaker notes with sample pathway.'
slide2=deck.slides.add_slide(deck.slide_layouts[6]); slide2.shapes.add_textbox(Inches(1),Inches(1),Inches(5),Inches(2)).text='Second slide without notes.'
deck.save(out/'fixture.pptx')
from openpyxl import Workbook
book=Workbook(); sheet=book.active; sheet.title='Primers'; sheet.append(['Gene','Primer']); sheet.append(['NEU1','ATCG']); sheet.append(['Count','=1+2']); sheet.merge_cells('D1:E1'); book.save(out/'fixture.xlsx')
