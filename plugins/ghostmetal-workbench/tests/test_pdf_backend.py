"""Actual PDFium regression tests; run with the provisioned release Python.

Fixtures are synthetic PDFs built here, without a second PDF implementation.
The Unicode fixture tests its explicit ToUnicode map, not glyph appearance.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest

DOCUMENTS = Path(__file__).resolve().parents[1] / 'documents'
WORKER = Path(os.environ.get('GM_PDF_TEST_WORKER', DOCUMENTS / 'document_worker.py')).resolve()


def pdf_bytes(contents, unicode_map=False):
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'']
    objects.append(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica' + (b' /ToUnicode 4 0 R' if unicode_map else b'') + b' >>')
    if unicode_map:
        cmap = b'/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Test def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 4 beginbfchar <41> <0422> <42> <0435> <43> <04410442> <44> <D83DDCBB> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end'
        objects.append(b'<< /Length ' + str(len(cmap)).encode() + b' >>\nstream\n' + cmap + b'\nendstream')
    kids = []
    for content in contents:
        page_id = len(objects) + 1
        kids.append(str(page_id).encode() + b' 0 R')
        objects.append(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + str(page_id + 1).encode() + b' 0 R >>')
        objects.append(b'<< /Length ' + str(len(content)).encode() + b' >>\nstream\n' + content + b'\nendstream')
    objects[1] = b'<< /Type /Pages /Count ' + str(len(kids)).encode() + b' /Kids [' + b' '.join(kids) + b'] >>'
    data = bytearray(b'%PDF-1.7\n')
    offsets = [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(str(i).encode() + b' 0 obj\n' + obj + b'\nendobj\n')
    xref = len(data)
    data.extend(b'xref\n0 ' + str(len(offsets)).encode() + b'\n0000000000 65535 f \n')
    for offset in offsets[1:]:
        data.extend(f'{offset:010} 00000 n \n'.encode())
    data.extend(b'trailer\n<< /Size ' + str(len(offsets)).encode() + b' /Root 1 0 R >>\nstartxref\n' + str(xref).encode() + b'\n%%EOF\n')
    return bytes(data)


class PdfiumTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='gm-pdfium-test-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / 'sample.pdf'
        self.source.write_bytes(pdf_bytes([b'BT /F1 12 Tf 20 150 Td (First page marker) Tj ET', b'BT /F1 12 Tf 20 150 Td (Second page marker) Tj ET']))
        self.before = hashlib.sha256(self.source.read_bytes()).hexdigest()

    def call(self, action, options=None, source=None, ok=True):
        process = subprocess.run([sys.executable, '-I', '-B', '-X', 'utf8', str(WORKER)], input=json.dumps({'action': action, 'path': str(source or self.source), 'options': options or {}}), capture_output=True, text=True, encoding='utf-8', timeout=40)
        try:
            value = json.loads(process.stdout)
        except Exception:
            self.fail(f'Worker did not return JSON: {process.stderr[:1000]}')
        self.assertEqual(value['ok'], ok, value)
        self.assertEqual(process.returncode, 0 if ok else 1, value)
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.before)
        return value['result'] if ok else value['error']

    def test_actual_backend_and_page_locations(self):
        self.assertEqual(self.call('capabilities')['pdfBackend'], 'pdfium')
        result = self.call('extract', {'ocr': 'off'})
        self.assertEqual(result['metadata']['pageCount'], 2)
        self.assertEqual([c['locator']['page'] for c in result['chunks']], [1, 2])
        self.assertEqual([c['text'] for c in result['chunks']], ['First page marker', 'Second page marker'])

    def test_unicode_map_preserves_cyrillic_and_non_bmp(self):
        source = self.root / 'unicode.pdf'
        source.write_bytes(pdf_bytes([b'BT /F1 12 Tf 20 150 Td (ABCD) Tj ET'], unicode_map=True))
        self.assertEqual(self.call('extract', {'ocr': 'off'}, source)['chunks'][0]['text'], 'Тест💻')

    def test_render_all_pages_real_png(self):
        result = self.call('renderPdf', {'outputDir': str(self.root / 'render'), 'dpi': 72})
        self.assertEqual(result['pageCount'], 2)
        for preview in result['previews']:
            data = Path(preview['path']).read_bytes()
            self.assertEqual(data[:8], b'\x89PNG\r\n\x1a\n')
            self.assertEqual(struct.unpack('>II', data[16:24]), (200, 200))
            self.assertEqual((preview['width'], preview['height']), (200, 200))
            self.assertGreater(len(data), 500)

    def test_render_limit_does_not_leave_partial_output(self):
        output = self.root / 'blocked-render'
        self.assertEqual(self.call('renderPdf', {'outputDir': str(output), 'maxRenderPages': 1}, ok=False)['code'], 'render_page_limit')
        self.assertFalse(output.exists())

    def test_audit_keeps_failed_count_and_visual_requirement(self):
        result = self.call('audit', {'expectedPages': 3})
        self.assertEqual(result['verdict'], 'failed')
        self.assertTrue(result['visualReviewRequired'])
        self.assertTrue(any(i['code'] == 'count_mismatch' for i in result['issues']))

    def test_outside_text_is_reported(self):
        source = self.root / 'outside.pdf'
        source.write_bytes(pdf_bytes([b'BT /F1 12 Tf 190 100 Td (Overflow marker) Tj ET']))
        result = self.call('audit', {}, source)
        self.assertTrue(any(i['code'] == 'text_outside_page' for i in result['issues']), result)

    def test_blank_pdf_reports_ocr_need(self):
        source = self.root / 'blank.pdf'
        source.write_bytes(pdf_bytes([b'']))
        result = self.call('audit', {}, source)
        self.assertTrue(any(i['code'] == 'image_only_page' for i in result['issues']))
        self.assertTrue(any(w['code'] == 'no_text' for w in result['warnings']))

    def test_invalid_pdf_fails_without_rendered_output(self):
        source = self.root / 'invalid.pdf'
        source.write_bytes(b'not a pdf')
        output = self.root / 'invalid-render'
        self.assertEqual(self.call('renderPdf', {'outputDir': str(output)}, source, ok=False)['code'], 'invalid_pdf')
        self.assertFalse(output.exists())


if __name__ == '__main__':
    unittest.main()
