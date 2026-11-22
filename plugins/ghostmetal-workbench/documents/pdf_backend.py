"""Read-only PDF adapters. PDFium is shipped; PyMuPDF remains optional.

PDF text order is a heuristic, not a reconstruction of tables or reading order.
No JavaScript, embedded files, forms, or document actions are executed.
"""
from contextlib import contextmanager, closing


class PdfError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def module():
    try:
        import pypdfium2
        return 'pdfium', pypdfium2
    except ImportError:
        try:
            import pymupdf
            return 'pymupdf', pymupdf
        except ImportError:
            try:
                import fitz
                return 'pymupdf', fitz
            except ImportError:
                return None, None


def available():
    return module()[0]


class Page:
    def __init__(self, page, kind, api):
        self.page, self.kind, self.api = page, kind, api
        if kind == 'pdfium':
            self.width, self.height = page.get_size()
        else:
            self.width, self.height = page.rect.width, page.rect.height

    def text(self):
        if self.kind == 'pdfium':
            with closing(self.page.get_textpage()) as text:
                return text.get_text_bounded(errors='replace').replace('\r\n', '\n')
        return self.page.get_text('text', sort=True)

    def render(self, destination, scale):
        if self.kind == 'pdfium':
            bitmap = self.page.render(scale=scale, may_draw_forms=False)
            try:
                image = bitmap.to_pil()
                try:
                    image.save(destination, format='PNG')
                    return image.width, image.height
                finally:
                    image.close()
            finally:
                bitmap.close()
        pixmap = self.page.get_pixmap(matrix=self.api.Matrix(scale, scale), alpha=False)
        pixmap.save(destination)
        return pixmap.width, pixmap.height

    def outside_text(self):
        if self.kind == 'pdfium':
            left, bottom, right, top = self.page.get_bbox()
            with closing(self.page.get_textpage()) as text:
                count = text.count_rects()
                if count > 200000:
                    raise PdfError('pdf_geometry_limit', 'PDF text geometry exceeds the audit limit.')
                for i in range(count):
                    x0, y0, x1, y1 = text.get_rect(i)
                    if x0 < left or y0 < bottom or x1 > right or y1 > top:
                        value = text.get_text_bounded(x0, y0, x1, y1, errors='replace').strip()
                        if len(value) > 1:
                            yield value
        else:
            for block in self.page.get_text('dict').get('blocks', []):
                for line in block.get('lines', []):
                    for span in line.get('spans', []):
                        if not self.page.rect.contains(self.api.Rect(span['bbox'])) and len(span.get('text', '').strip()) > 1:
                            yield span['text']


class Document:
    def __init__(self, filename):
        self.kind, self.api = module()
        if self.kind is None:
            raise PdfError('pdf_unavailable', 'No PDF text/rendering backend is installed.')
        if self.kind == 'pdfium':
            try:
                self.document = self.api.PdfDocument(filename)
            except self.api.PdfiumError as error:
                code = 'encrypted_pdf' if error.err_code == 4 else 'invalid_pdf'
                raise PdfError(code, 'PDF requires a password.' if code == 'encrypted_pdf' else 'PDF could not be opened.') from error
            self.metadata = {key.lower(): value for key, value in self.document.get_metadata_dict().items()}
        else:
            self.document = self.api.open(filename)
            if self.document.needs_pass:
                self.document.close()
                raise PdfError('encrypted_pdf', 'PDF requires a password.')
            self.metadata = self.document.metadata

    def __len__(self):
        return len(self.document)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.document.close()

    @contextmanager
    def page(self, index):
        page = self.document[index]
        try:
            yield Page(page, self.kind, self.api)
        finally:
            if self.kind == 'pdfium':
                page.close()

    def pages(self, limit=None):
        for i in range(min(len(self), len(self) if limit is None else limit)):
            with self.page(i) as page:
                yield i, page
