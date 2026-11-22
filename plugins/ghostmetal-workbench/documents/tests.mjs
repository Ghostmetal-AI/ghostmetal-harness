import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { extractDocument, auditDocument, documentCapabilities } from './index.mjs';
import {pythonCandidates} from '../runtime-paths.mjs';
const exec=promisify(execFile);
const here=path.dirname(fileURLToPath(import.meta.url));
const root=await mkdtemp(path.join(tmpdir(),'gm-document-tests-'));
const bundled=pythonCandidates({configured:process.env.GM_DOCUMENT_TEST_PYTHON,installRoot:path.resolve(here,'../../..')})[0];
assert.ok(bundled,'A provisioned document-test Python runtime is required');
await exec(bundled,[path.join(here,'test-fixtures.py'),root],{windowsHide:true});
await exec(bundled,['-c', String.raw`
import fitz,sys,os
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
root=Path(sys.argv[1]); doc=fitz.open(); page=doc.new_page(); page.insert_text((72,72),'Native PDF primer ATCG sample 123'); doc.save(root/'native.pdf')
image=Image.new('RGB',(1500,500),'white'); draw=ImageDraw.Draw(image); font=ImageFont.truetype(os.environ['GM_DOCUMENT_TEST_FONT'],64) if os.environ.get('GM_DOCUMENT_TEST_FONT') else ImageFont.load_default(size=64); draw.text((70,100),'Medical DNA sample 123',font=font,fill='black'); draw.text((70,200),'NEU1 ATCG control',font=font,fill='black'); image.save(root/'scan.png')
scan=fitz.open(); page=scan.new_page(width=750,height=250); page.insert_image(page.rect,filename=str(root/'scan.png')); scan.save(root/'scan.pdf')
`,root],{windowsHide:true});

test('capabilities detect actual PDF and Russian OCR engines',async()=>{
 const c=await documentCapabilities(); assert.equal(c.pdfText,true); assert.equal(c.ocr.available,true); assert.ok(c.ocr.languages.includes('ru'));
});
test('DOCX paragraphs and table rows have exact logical locators',async()=>{
 const d=await extractDocument(path.join(root,'fixture.docx'));
 assert.equal(d.metadata.tableCount,1); assert.ok(d.chunks.some(x=>x.locator.table===1&&x.locator.row===2&&x.text.includes('NEU1')));
 assert.ok(d.chunks.some(x=>x.locator.paragraph===2&&x.text.includes('123')));
});
test('PPTX includes correct slide order and speaker notes',async()=>{
 const d=await extractDocument(path.join(root,'fixture.pptx'));
 assert.equal(d.metadata.slideCount,2); assert.equal(d.metadata.slidesWithNotes,1); assert.ok(d.chunks.some(x=>x.locator.slide===1&&x.locator.part==='notes'&&x.text.includes('pathway')));
});
test('XLSX includes sheet, row and formulas without executing them',async()=>{
 const d=await extractDocument(path.join(root,'fixture.xlsx'));
 assert.equal(d.metadata.formulaCount,1); assert.ok(d.chunks[0].text.includes('=1+2')); assert.equal(d.chunks[0].locator.sheet,'Primers'); assert.equal(d.chunks[0].locator.rowStart,1);
});
test('PDF native extraction preserves page locations',async()=>{
 const d=await extractDocument(path.join(root,'native.pdf'),{ocr:'off'}); assert.equal(d.metadata.pageCount,1); assert.equal(d.chunks[0].locator.page,1); assert.ok(d.chunks[0].text.includes('ATCG')); assert.equal(d.chunks[0].locator.ocr,false);
});
test('scanned PDF OCR reads actual raster text and marks uncertainty',async()=>{
 const d=await extractDocument(path.join(root,'scan.pdf'),{ocr:'auto',language:'en-US'}); assert.equal(d.metadata.ocrPages,1); assert.equal(d.chunks[0].locator.ocr,true); assert.match(d.chunks[0].text,/DNA.*sample.*123/i); assert.equal(d.chunks[0].requiresVisualVerification,true);
});
test('OCR limit reports incomplete extraction rather than success',async()=>{
 const d=await extractDocument(path.join(root,'scan.pdf'),{maxOcrPages:0}); assert.equal(d.truncated,true); assert.ok(d.warnings.some(w=>w.code==='ocr_page_limit'));
});
test('bound total text extraction and reject relative paths',async()=>{
 const f=path.join(root,'long.txt'); await writeFile(f,'a'.repeat(2000)); const d=await extractDocument(f,{maxChars:150}); assert.equal(d.metadata.extractedChars,150); assert.equal(d.truncated,true); await assert.rejects(()=>extractDocument('relative.docx'),{code:'absolute_path_required'});
});
test('numbered assessment headings catch missing variants and incorrect ticket count',async()=>{
 const f=path.join(root,'assessment.txt'); await writeFile(f,'VARIANT 1\nquestions\nVARIANT 3\nquestions\nЗАЧЁТНЫЙ БИЛЕТ № 1\nquestions\nЗАЧЁТНЫЙ БИЛЕТ № 2\n');
 const q=await auditDocument(f,{render:false,outputDir:root,expectedVariants:3,expectedTickets:3});
 assert.equal(q.verdict,'failed'); assert.ok(q.issues.some(x=>x.code==='numbering_sequence')); assert.equal(q.metadata.numberedSections.tickets.numbers.length,2);
});
test('PPTX audit catches overlap, small font, missing notes and count mismatch',async()=>{
 const f=path.join(root,'fixture.pptx'); const before=await readFile(f); const q=await auditDocument(f,{render:false,outputDir:root,expectedSlides:3});
 assert.equal(q.verdict,'failed'); for(const code of ['count_mismatch','small_explicit_font','text_boxes_overlap','missing_notes']) assert.ok(q.issues.some(x=>x.code===code),code); assert.equal(q.sourcePreserved,true); assert.deepEqual(await readFile(f),before);
});
test('PDF QA renders every page and never marks visual review complete',async()=>{
 const q=await auditDocument(path.join(root,'native.pdf'),{outputDir:root,expectedPages:1}); assert.equal(q.previews.length,1); assert.equal(q.visualReviewRequired,true); assert.equal(q.checks.find(x=>x.name==='all_pages_rendered').passed,true); assert.ok((await readFile(q.previews[0].path)).length>1000);
});
test('DOCX real LibreOffice render produces page previews',async()=>{
 const q=await auditDocument(path.join(root,'fixture.docx'),{outputDir:root,expectedPages:1,renderTimeoutMs:120000}); assert.equal(q.previews.length,1,JSON.stringify(q.issues)); assert.equal(q.sourcePreserved,true); assert.equal(q.checks.find(x=>x.name==='all_pages_rendered').passed,true);
});
test('PPTX real LibreOffice render produces both slides',async()=>{
 const q=await auditDocument(path.join(root,'fixture.pptx'),{outputDir:root,renderTimeoutMs:120000}); assert.equal(q.previews.length,2,JSON.stringify(q.issues)); assert.equal(q.sourcePreserved,true);
});
console.log('Fixture outputs:',root);
