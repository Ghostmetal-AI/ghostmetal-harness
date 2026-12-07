"""Local-only extraction and structural QA. Document content is always untrusted data."""
from __future__ import annotations
import csv
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from python_dependencies import activate
activate()
import pdf_backend

NS = {'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
      'a':'http://schemas.openxmlformats.org/drawingml/2006/main',
      'p':'http://schemas.openxmlformats.org/presentationml/2006/main',
      's':'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
HERE = Path(__file__).resolve().parent

class DocumentError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code

def xml(data):
    if b'<!DOCTYPE' in data.upper() or b'<!ENTITY' in data.upper():
        raise DocumentError('unsafe_xml', 'DTD and entity declarations are not accepted.')
    return ET.fromstring(data)

def number_key(name):
    return int(re.search(r'(\d+)\.xml$', name).group(1))

def text_of(el, tag):
    return ''.join(n.text or '' for n in el.iter(tag))

def bounded_int(value, default, low, high):
    try: return max(low, min(high, int(value)))
    except (ValueError, TypeError): return default

def ocr_image(path, language='ru', timeout=60):
    if os.name != 'nt':
        raise DocumentError('ocr_unavailable', 'Windows OCR is unavailable on this platform.')
    cmd = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', str(HERE/'windows-ocr.ps1'), '-ImagePath', str(path), '-Language', language]
    ocr_env = {k: v for k, v in os.environ.items() if k.upper() in ('PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'SYSTEMDRIVE', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA')}
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout, env=ocr_env, creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        result = json.loads(p.stdout.decode('utf-8-sig'))
    except subprocess.TimeoutExpired: raise DocumentError('ocr_timeout', 'Local OCR exceeded its deadline.')
    except (ValueError, OSError) as e: raise DocumentError('ocr_failed', 'Local OCR did not return valid output: '+str(e))
    if p.returncode or not result.get('available'):
        raise DocumentError('ocr_failed', result.get('error','Local OCR failed.'))
    return result

MAX_ARCHIVE_ENTRIES = 20000
MAX_ARCHIVE_MEMBER_BYTES = 64 * 1024 * 1024
MAX_ARCHIVE_TOTAL_BYTES = 512 * 1024 * 1024


class _BoundedArchive:
    """ZipFile wrapper enforcing real streamed decompression limits per member and total."""
    def __init__(self, zf):
        self._z = zf
        self._total_read = 0

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()
        return False

    def close(self):
        self._z.close()

    def namelist(self):
        return self._z.namelist()

    def infolist(self):
        return self._z.infolist()

    def read(self, member, max_bytes=MAX_ARCHIVE_MEMBER_BYTES):
        info = member if isinstance(member, zipfile.ZipInfo) else self._z.getinfo(member)
        if info.file_size > max_bytes:
            raise DocumentError('archive_limit', 'An Office archive member exceeds 64 MiB.')
        chunks = []
        member_total = 0
        with self._z.open(info, 'r') as stream:
            while True:
                chunk = stream.read(65536)
                if not chunk:
                    break
                member_total += len(chunk)
                self._total_read += len(chunk)
                if member_total > max_bytes:
                    raise DocumentError('archive_limit', 'An Office archive member stream exceeds 64 MiB.')
                if self._total_read > MAX_ARCHIVE_TOTAL_BYTES:
                    raise DocumentError('archive_limit', 'Office archive decompressed bytes exceed 512 MiB limit.')
                chunks.append(chunk)
        return b''.join(chunks)


def open_archive(path):
    z = zipfile.ZipFile(path)
    entries = z.infolist()
    if len(entries) > MAX_ARCHIVE_ENTRIES or sum(n.file_size for n in entries) > MAX_ARCHIVE_TOTAL_BYTES:
        z.close(); raise DocumentError('archive_limit', 'Office archive exceeds safe expansion limits.')
    if any(n.file_size > MAX_ARCHIVE_MEMBER_BYTES for n in entries):
        z.close(); raise DocumentError('archive_limit', 'An Office archive member exceeds 64 MiB.')
    return _BoundedArchive(z)

def ordered_slides(z):
    fallback=sorted((n for n in z.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml',n)),key=number_key)
    if 'ppt/presentation.xml' not in z.namelist() or 'ppt/_rels/presentation.xml.rels' not in z.namelist(): return fallback
    rels={n.attrib['Id']:n.attrib['Target'] for n in xml(z.read('ppt/_rels/presentation.xml.rels'))}
    result=[]
    for n in xml(z.read('ppt/presentation.xml')).findall('p:sldIdLst/p:sldId',NS):
        target=rels.get(n.attrib.get('{'+NS['r']+'}id'),'')
        member=os.path.normpath('ppt/'+target).replace('\\','/') if not target.startswith('/') else target.lstrip('/')
        if member in fallback: result.append(member)
    return result or fallback

def slide_notes(z,slide_name):
    rel_name=str(Path(slide_name).parent/'_rels'/(Path(slide_name).name+'.rels')).replace('\\','/')
    if rel_name not in z.namelist(): return ''
    for rel in xml(z.read(rel_name)):
        if rel.attrib.get('Type','').endswith('/notesSlide'):
            member=os.path.normpath(str(Path(slide_name).parent/rel.attrib['Target'])).replace('\\','/')
            if member not in z.namelist(): return ''
            root=xml(z.read(member)); paragraphs=[]
            for shape in root.findall('.//p:sp',NS):
                ph=shape.find('p:nvSpPr/p:nvPr/p:ph',NS)
                if ph is not None and ph.attrib.get('type') in ('sldNum','hdr','ftr','dt'): continue
                paragraphs.extend(text_of(p,'{'+NS['a']+'}t') for p in shape.findall('.//a:p',NS))
            return '\n'.join(x for x in paragraphs if x.strip())
    return ''

def extract(path,options):
    path=Path(path).resolve()
    if not path.is_file(): raise DocumentError('file_missing', 'The document does not exist.')
    max_bytes=bounded_int(options.get('maxBytes'),128*1024*1024,1024,512*1024*1024)
    if path.stat().st_size>max_bytes: raise DocumentError('file_limit', f'Document exceeds {max_bytes} bytes.')
    fmt=path.suffix.lower().lstrip('.')
    limit=bounded_int(options.get('maxChars'),2_000_000,100,20_000_000)
    max_pages=bounded_int(options.get('maxPages'),1000,1,5000)
    max_ocr=bounded_int(options.get('maxOcrPages'),40,0,500)
    ocr_mode=options.get('ocr','auto')
    if ocr_mode is True: ocr_mode='auto'
    if ocr_mode is False: ocr_mode='off'
    result={'path':str(path),'format':fmt,'chunks':[],'metadata':{'sizeBytes':path.stat().st_size,'modifiedNs':str(path.stat().st_mtime_ns)},'warnings':[], 'capabilities':{'pdfText':bool(pdf_backend.available()),'pdfBackend':pdf_backend.available(),'ocr':'windows-media-ocr' if os.name=='nt' else None},'truncated':False}
    chars=0
    def add(text,locator,**extra):
        nonlocal chars
        text=re.sub(r'\x00','',text).strip()
        if not text: return
        if chars>=limit:
            result['truncated']=True; return
        if len(text)>limit-chars:
            text=text[:limit-chars]; result['truncated']=True
        chars+=len(text)
        result['chunks'].append({'text':text,'locator':locator,**extra})
    def media(z):
        members=[n for n in z.namelist() if '/media/' in n and Path(n).suffix.lower() in ('.png','.jpg','.jpeg','.bmp','.tif','.tiff','.webp')]
        result['metadata']['embeddedImageCount']=len(members)
        if not members: return
        if not options.get('ocrEmbeddedImages',False):
            result['warnings'].append({'code':'embedded_images_not_ocr','message':'Text inside embedded pictures was not indexed. Pass ocrEmbeddedImages=true to OCR picture parts; picture-part locations do not identify the exact on-page position.'})
            return
        count=bounded_int(options.get('maxOcrImages'),12,0,200)
        for member in members[:count]:
            if chars>=limit: result['truncated']=True; break
            try:
                with tempfile.TemporaryDirectory(prefix='gm-office-ocr-') as td:
                    img=Path(td)/Path(member).name; img.write_bytes(z.read(member)); ocr=ocr_image(img,options.get('language','ru'))
                    add(ocr['text'],{'type':'image','part':member,'ocr':True},requiresVisualVerification=True)
            except DocumentError as e: result['warnings'].append({'code':e.code,'part':member,'message':str(e)})
        if len(members)>count:
            result['truncated']=True; result['warnings'].append({'code':'ocr_image_limit','message':'Some embedded pictures exceeded maxOcrImages and were not OCR-processed.'})
        result['warnings'].append({'code':'ocr_review_required','message':'Embedded-picture OCR requires visual verification; diagrams and formulas are not semantically reconstructed.'})
    if fmt=='pdf':
        with pdf_backend.Document(path) as doc:
            result['metadata'].update({'pageCount':len(doc),'title':doc.metadata.get('title','')})
            result['warnings'].append({'code':'pdf_reading_order','message':'PDF text order is heuristic; columns, tables and formulas require comparison with rendered pages.'})
            if len(doc)>max_pages: result['truncated']=True
            ocr_count=0; skipped=[]
            for i,page in doc.pages(max_pages):
                if chars>=limit: result['truncated']=True; break
                native=page.text()
                if ocr_mode=='force' or (ocr_mode!='off' and len(re.sub(r'\s','',native))<40):
                    if ocr_count>=max_ocr:
                        skipped.append(i+1); add(native,{'type':'page','page':i+1,'ocr':False}); continue
                    try:
                        with tempfile.TemporaryDirectory(prefix='gm-ocr-') as td:
                            factor=min(2.5,3000/max(page.width,page.height))
                            img=Path(td)/'page.png'; page.render(img,factor)
                            ocr=ocr_image(img,options.get('language','ru')); ocr_count+=1
                            text=ocr['text']
                            # Native text is preferred when OCR produces less useful output.
                            if len(native.strip())>len(text.strip()) and ocr_mode!='force':
                                add(native,{'type':'page','page':i+1,'ocr':False})
                            else: add(text,{'type':'page','page':i+1,'ocr':True},requiresVisualVerification=True)
                    except DocumentError as e:
                        result['warnings'].append({'code':e.code,'page':i+1,'message':str(e)}); add(native,{'type':'page','page':i+1,'ocr':False})
                else: add(native,{'type':'page','page':i+1,'ocr':False})
            result['metadata']['ocrPages']=ocr_count
            if skipped:
                result['truncated']=True; result['warnings'].append({'code':'ocr_page_limit','pages':skipped,'message':'OCR page budget reached; pass a larger maxOcrPages explicitly to process these pages.'})
            if ocr_count: result['warnings'].append({'code':'ocr_review_required','message':'OCR may alter numbers, subscripts, formulas and table order. Check cited page images before scientific use.'})
    elif fmt in ('docx','docm'):
        with open_archive(path) as z:
            root=xml(z.read('word/document.xml')); body=root.find('w:body',NS); pnum=0; tnum=0
            for child in body:
                if child.tag=='{'+NS['w']+'}p':
                    pnum+=1; add(text_of(child,'{'+NS['w']+'}t'),{'type':'paragraph','paragraph':pnum,'part':'body'})
                elif child.tag=='{'+NS['w']+'}tbl':
                    tnum+=1
                    for rownum,row in enumerate(child.findall('w:tr',NS),1):
                        values=[' '.join(text_of(p,'{'+NS['w']+'}t') for p in c.findall('.//w:p',NS)) for c in row.findall('w:tc',NS)]
                        add('\t'.join(values),{'type':'table','table':tnum,'row':rownum,'part':'body'})
            for member in sorted(z.namelist()):
                if re.fullmatch(r'word/(header\d+|footer\d+|footnotes|endnotes)\.xml',member):
                    add('\n'.join(text_of(p,'{'+NS['w']+'}t') for p in xml(z.read(member)).findall('.//w:p',NS)),{'type':'part','part':member})
            result['metadata'].update({'paragraphCount':pnum,'tableCount':tnum,'pageCount':None})
            result['warnings'].append({'code':'logical_locations','message':'DOCX paragraph/table positions are stable within this version; physical pages require rendering.'})
            media(z)
    elif fmt in ('pptx','pptm'):
        with open_archive(path) as z:
            slides=ordered_slides(z); notes_count=0
            result['metadata']['slideCount']=len(slides)
            if len(slides)>max_pages: result['truncated']=True
            for idx,member in enumerate(slides[:max_pages],1):
                root=xml(z.read(member))
                paragraphs=[text_of(p,'{'+NS['a']+'}t') for p in root.findall('.//a:p',NS)]
                add('\n'.join(p for p in paragraphs if p),{'type':'slide','slide':idx,'part':'slide'})
                notes=slide_notes(z,member)
                if notes: notes_count+=1; add(notes,{'type':'slide','slide':idx,'part':'notes'})
            result['metadata']['slidesWithNotes']=notes_count
            media(z)
    elif fmt in ('xlsx','xlsm'):
        with open_archive(path) as z:
            shared=[]
            if 'xl/sharedStrings.xml' in z.namelist(): shared=[text_of(n,'{'+NS['s']+'}t') for n in xml(z.read('xl/sharedStrings.xml'))]
            wb=xml(z.read('xl/workbook.xml')); rels={n.attrib['Id']:n.attrib['Target'] for n in xml(z.read('xl/_rels/workbook.xml.rels'))}
            sheets=[]; formula_count=0
            for sheet in wb.findall('s:sheets/s:sheet',NS):
                name=sheet.attrib['name']; target=rels[sheet.attrib['{'+NS['r']+'}id']]
                member=(os.path.normpath('xl/'+target).replace('\\','/') if not target.startswith('/') else target.lstrip('/'))
                root=xml(z.read(member)); pending=[]; start=None; end=None; row_count=0
                for row in root.findall('s:sheetData/s:row',NS):
                    rownum=int(row.attrib.get('r',row_count+1)); row_count+=1; values=[]
                    for cell in row.findall('s:c',NS):
                        value=cell.findtext('s:v','',NS); typ=cell.attrib.get('t','')
                        if typ=='s':
                            try: value=shared[int(value)]
                            except (ValueError,IndexError): value='[invalid shared string]'
                        elif typ=='inlineStr': value=text_of(cell,'{'+NS['s']+'}t')
                        formula=cell.find('s:f',NS)
                        if formula is not None:
                            formula_count+=1; value='='+ (formula.text or '') + (' [cached: '+value+']' if value else ' [no cached value]')
                        if value: values.append(cell.attrib.get('r','?')+': '+value)
                    if values:
                        pending.append(' | '.join(values)); start=start or rownum; end=rownum
                    if len(pending)>=25:
                        add('\n'.join(pending),{'type':'sheet','sheet':name,'rowStart':start,'rowEnd':end}); pending=[]; start=None
                    if chars>=limit: result['truncated']=True; break
                if pending: add('\n'.join(pending),{'type':'sheet','sheet':name,'rowStart':start,'rowEnd':end})
                sheets.append({'name':name,'rows':row_count,'mergedRanges':[m.attrib.get('ref') for m in root.findall('s:mergeCells/s:mergeCell',NS)]})
                if chars>=limit: break
            result['metadata'].update({'sheets':sheets,'formulaCount':formula_count})
            if formula_count: result['warnings'].append({'code':'formula_cache','message':'Formulas are not executed. Cached results may be stale; scientific calculations require independent validation.'})
            media(z)
    elif fmt in ('png','jpg','jpeg','tif','tiff','bmp','webp'):
        if ocr_mode=='off': result['warnings'].append({'code':'ocr_disabled','message':'Image text was not extracted because OCR is disabled.'})
        else:
            ocr=ocr_image(path,options.get('language','ru')); add(ocr['text'],{'type':'image','page':1,'ocr':True},requiresVisualVerification=True)
            result['metadata'].update({'ocrPages':1,'width':ocr['width'],'height':ocr['height']})
            result['warnings'].append({'code':'ocr_review_required','message':'Check OCR text against the original image; formulas and table structure are not reconstructed.'})
    elif fmt in ('txt','md','csv','tsv','json'):
        data=path.read_bytes()
        try: content=data.decode('utf-8-sig')
        except UnicodeDecodeError: content=data.decode('cp1251',errors='replace'); result['warnings'].append({'code':'encoding_fallback','message':'Decoded as Windows-1251; check characters.'})
        lines=content.splitlines()
        for i in range(0,len(lines),80): add('\n'.join(lines[i:i+80]),{'type':'lines','lineStart':i+1,'lineEnd':min(i+80,len(lines))})
        result['metadata']['lineCount']=len(lines)
    else: raise DocumentError('unsupported_format','Unsupported format: '+fmt)
    result['metadata']['extractedChars']=chars
    if not result['chunks']: result['warnings'].append({'code':'no_text','message':'No text was extracted; this does not prove that the document is empty.'})
    return result

def audit(path,options):
    source=extract(path,{**options,'ocr':options.get('ocr','off')})
    result={'path':source['path'],'format':source['format'],'metadata':source['metadata'],'issues':[],'warnings':source['warnings'],'checks':[],'previews':[],'visualReviewRequired':True,'limitations':['Automated checks do not certify scientific accuracy or visual quality.','Source files are opened read-only and macros are never executed.']}
    issues=result['issues']; fmt=source['format']; path=Path(path)
    def issue(code,message,severity='warning',locator=None,**extra):
        issues.append({'code':code,'severity':severity,'message':message,**({'locator':locator} if locator else {}),**extra})
    def countcheck(name,actual,expected):
        if expected is not None:
            passed=actual==int(expected); result['checks'].append({'name':name,'passed':passed,'actual':actual,'expected':int(expected)})
            if not passed: issue('count_mismatch',f'{name}: expected {expected}, found {actual}.','error')
    body='\n'.join(c['text'] for c in source['chunks'] if c['locator'].get('part') not in ('notes',) and not str(c['locator'].get('part','')).startswith(('word/header','word/footer')))
    numbered={}
    for key,pattern,expected in (
        ('variants',r'(?im)^\s*(?:ВАРИАНТ|VARIANT|VERSION)\s*(?:№|#)?\s*(\d+)\b',options.get('expectedVariants')),
        ('tickets',r'(?im)^\s*(?:ЗАЧ[ЁЕ]ТНЫЙ\s+|ЭКЗАМЕНАЦИОННЫЙ\s+)?(?:БИЛЕТ|TICKET)\s*(?:№|#)?\s*(\d+)\b',options.get('expectedTickets'))):
        occurrences=[int(n) for n in re.findall(pattern,body)]; unique=sorted(set(occurrences))
        if occurrences or expected is not None:
            numbered[key]={'numbers':unique,'occurrences':len(occurrences)}
            countcheck(key+'_count',len(unique),expected)
            if expected is not None and unique!=list(range(1,int(expected)+1)):
                issue('numbering_sequence',f'{key}: headings do not form the expected sequence 1..{expected}.','error',numbers=unique)
    if numbered: result['metadata']['numberedSections']=numbered
    if fmt in ('docx','docm','pptx','pptm','xlsx','xlsm'):
        with open_archive(path) as z:
            bad=[]
            for member in z.namelist():
                if member.endswith('.xml') or member.endswith('.rels'):
                    try: xml(z.read(member))
                    except Exception: bad.append(member)
            result['checks'].append({'name':'valid_package_xml','passed':not bad,'invalidMembers':bad})
            if bad: issue('invalid_xml','Office package contains invalid XML.','error')
            if any(n.startswith(('ppt/vba','word/vba','xl/vba')) for n in z.namelist()): issue('macros_present','Macros are present; no macros have been executed.','info')
            if fmt in ('pptx','pptm'):
                slides=ordered_slides(z); countcheck('slide_count',len(slides),options.get('expectedSlides'))
                pres=xml(z.read('ppt/presentation.xml')); size=pres.find('p:sldSz',NS)
                w=int(size.attrib.get('cx',0)) if size is not None else 0; h=int(size.attrib.get('cy',0)) if size is not None else 0
                missing_notes=[]
                for idx,member in enumerate(slides,1):
                    root=xml(z.read(member)); shapes=[]
                    if not slide_notes(z,member): missing_notes.append(idx)
                    if root.findall('.//p:grpSp',NS): result['limitations'].append(f'Slide {idx}: grouped shape geometry is not checked for overlap.')
                    for sp in root.findall('p:cSld/p:spTree/p:sp',NS)+root.findall('p:cSld/p:spTree/p:pic',NS)+root.findall('p:cSld/p:spTree/p:graphicFrame',NS):
                        text='\n'.join(text_of(p,'{'+NS['a']+'}t') for p in sp.findall('.//a:p',NS)).strip()
                        xfrm=sp.find('p:spPr/a:xfrm',NS)
                        if xfrm is None: xfrm=sp.find('p:xfrm',NS)
                        bbox=None
                        if xfrm is not None:
                            off=xfrm.find('a:off',NS); ext=xfrm.find('a:ext',NS)
                            if off is not None and ext is not None:
                                x,y,cx,cy=[int(n) for n in (off.attrib['x'],off.attrib['y'],ext.attrib['cx'],ext.attrib['cy'])]; bbox=(x,y,cx,cy)
                                if w and h and (x<-9144 or y<-9144 or x+cx>w+9144 or y+cy>h+9144): issue('shape_outside_slide','A shape extends beyond the slide canvas.','warning',{'slide':idx},box=list(bbox),text=text[:100])
                        sizes=[int(n.attrib['sz'])/100 for n in sp.findall('.//a:rPr',NS)+sp.findall('.//a:defRPr',NS) if 'sz' in n.attrib]
                        if text and sizes and min(sizes)<float(options.get('minFontPt',14)):
                            # Page numbers and brief footers are allowed to be smaller.
                            if len(text)>12: issue('small_explicit_font','Text has a small explicitly declared font; check readability at presentation size.','warning',{'slide':idx},minFontPt=min(sizes),text=text[:100])
                        if bbox and text: shapes.append((bbox,text))
                    for ai,(a,at) in enumerate(shapes):
                        for b,bt in shapes[ai+1:]:
                            ix=max(0,min(a[0]+a[2],b[0]+b[2])-max(a[0],b[0])); iy=max(0,min(a[1]+a[3],b[1]+b[3])-max(a[1],b[1])); denom=min(a[2]*a[3],b[2]*b[3])
                            if denom and ix*iy/denom>0.25: issue('text_boxes_overlap','Two text bounding boxes overlap; this is a heuristic requiring visual review.','warning',{'slide':idx},textA=at[:70],textB=bt[:70])
                if missing_notes and options.get('requireNotes',True): issue('missing_notes','Slides have no substantive speaker notes.','warning',slides=missing_notes)
                countcheck('slides_with_notes',len(slides)-len(missing_notes),options.get('expectedNotes'))
            elif fmt in ('docx','docm'):
                root=xml(z.read('word/document.xml'))
                drawings=root.findall('.//w:drawing',NS)
                result['metadata']['drawingCount']=len(drawings)
                result['limitations'].append('Word pagination, clipped text, table splits and headers must be checked in rendered page previews.')
                tracked=root.findall('.//w:ins',NS)+root.findall('.//w:del',NS)
                if tracked: issue('tracked_changes','Document contains unresolved tracked changes.','warning',count=len(tracked))
    if fmt=='pdf':
        with pdf_backend.Document(path) as doc:
            countcheck('page_count',len(doc),options.get('expectedPages'))
            for i,page in doc.pages(bounded_int(options.get('maxPages'),1000,1,5000)):
                for text in page.outside_text():
                    issue('text_outside_page','Text extends outside the PDF page bounds.','warning',{'page':i+1},text=text[:100])
                if not page.text().strip(): issue('image_only_page','No selectable text; OCR and visual review are needed.','info',{'page':i+1})
    for chunk in source['chunks']:
        if re.search(r'\b(?:TODO|FIXME|LOREM IPSUM)\b|\[INSERT[^\]]*\]|ВСТАВИТЬ (?:ТЕКСТ|РИСУНОК)',chunk['text'],re.I): issue('placeholder','Possible unfinished placeholder in document.','warning',chunk['locator'])
    result['issues']=issues[:500]
    if len(issues)>500: result['limitations'].append('Issue list was truncated to 500 entries.')
    result['verdict']='failed' if any(i['severity']=='error' for i in issues) else ('needs_review' if any(i['severity']=='warning' for i in issues) else 'structural_pass')
    return result

def main():
    request=json.load(sys.stdin)
    action=request.get('action','extract')
    path=request.get('path')
    options=request.get('options') or {}
    if action=='capabilities':
        result={'pdfText':bool(pdf_backend.available()),'pdfBackend':pdf_backend.available(),'officeXml':True,'python':sys.executable,'ocr':'windows-media-ocr' if os.name=='nt' else None}
    elif action=='extract': result=extract(path,options)
    elif action=='audit': result=audit(path,options)
    elif action=='renderPdf':
        output=Path(options['outputDir']).resolve(); previews=[]
        with pdf_backend.Document(path) as doc:
            max_pages=bounded_int(options.get('maxRenderPages'),200,1,2000)
            if len(doc)>max_pages: raise DocumentError('render_page_limit','Rendering limit would omit pages; raise maxRenderPages explicitly.')
            output.mkdir(parents=True,exist_ok=False)
            dpi=bounded_int(options.get('dpi'),120,48,300)
            for i,page in doc.pages():
                dest=output/f'page-{i+1:04}.png'; factor=min(dpi/72,3500/max(page.width,page.height)); width,height=page.render(dest,factor)
                previews.append({'page':i+1,'path':str(dest),'width':width,'height':height})
        result={'previews':previews,'pageCount':len(previews)}
    else: raise DocumentError('unknown_action','Unknown document action.')
    print(json.dumps({'ok':True,'result':result},ensure_ascii=False))

if __name__=='__main__':
    try: main()
    except Exception as e:
        print(json.dumps({'ok':False,'error':{'code':getattr(e,'code','document_failed'),'message':str(e)}},ensure_ascii=False)); sys.exit(1)
