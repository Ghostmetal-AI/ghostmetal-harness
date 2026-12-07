"""Bounded, read-only Office text extractor. UTF-8 JSON on stdout; ZIP on stdin.

Only Python's standard library is loaded (-I -S at the caller). No extraction,
document mutation, network access, or user code execution is performed.
"""
import argparse
import hashlib
import io
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

MAX_INPUT = 64 * 1024 * 1024
MAX_UNCOMPRESSED = 64 * 1024 * 1024
MAX_XML = 8 * 1024 * 1024
MAX_ENTRIES = 4096
MAX_TEXT = 2_000_000
WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
DRAWING = "{http://schemas.openxmlformats.org/drawingml/2006/main}"


class Rejected(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message


def reject(code, message):
    raise Rejected(code, message)


def safe_entries(archive):
    infos = archive.infolist()
    if len(infos) > MAX_ENTRIES:
        reject("OFFICE_ZIP_LIMIT", "Office ZIP has too many entries.")
    seen, total = set(), 0
    for info in infos:
        name = info.orig_filename
        parts = name.rstrip("/").split("/")
        if (not name or "\x00" in name or name != info.filename or "\\" in name or
                name.startswith("/") or ":" in name or
                any(part in ("", ".", "..") for part in parts)):
            reject("OFFICE_UNSAFE_ZIP_PATH", "Office ZIP contains an unsafe entry path.")
        key = name.rstrip("/").casefold()
        if key in seen:
            reject("OFFICE_DUPLICATE_ZIP_PATH", "Office ZIP contains duplicate or ambiguous entry paths.")
        seen.add(key)
        if info.flag_bits & 1:
            reject("OFFICE_ENCRYPTED", "Encrypted Office ZIP entries are unsupported.")
        if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            reject("OFFICE_COMPRESSION", "Unsupported Office ZIP compression method.")
        total += info.file_size
        if info.file_size < 0 or total > MAX_UNCOMPRESSED:
            reject("OFFICE_ZIP_LIMIT", "Office ZIP exceeds the uncompressed size limit.")
    return infos


def xml_paragraphs(archive, info, namespace):
    if info.file_size > MAX_XML:
        reject("OFFICE_XML_LIMIT", "Office text XML exceeds the per-part size limit.")
    chunks = []
    total = 0
    with archive.open(info, "r") as stream:
        while True:
            chunk = stream.read(65536)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_XML:
                reject("OFFICE_XML_LIMIT", "Office text XML stream exceeds the per-part size limit.")
            chunks.append(chunk)
    data = b"".join(chunks)
    if len(data) != info.file_size:
        reject("OFFICE_ZIP_INCONSISTENT", "Office ZIP entry size is inconsistent.")
    # Markup is ASCII in UTF-8/16/32. Removing NULs also detects declarations in
    # UTF-16/32 XML rather than relying on the usual UTF-8 Office serialization.
    upper = data.replace(b"\x00", b"").upper()
    if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
        reject("OFFICE_XML_DECLARATION", "DTD/entity declarations are unsupported in Office text XML.")
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        reject("OFFICE_INVALID_XML", "Office text XML is malformed.")
    paragraphs = []
    for paragraph in root.iter(namespace + "p"):
        pieces = []
        for element in paragraph.iter():
            if element.tag == namespace + "t":
                pieces.append(element.text or "")
            elif element.tag == namespace + "tab":
                pieces.append("\t")
            elif element.tag in (namespace + "br", namespace + "cr"):
                pieces.append("\n")
        paragraphs.append("".join(pieces))
    return paragraphs


def extract(data, kind):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = safe_entries(archive)
            if kind == "docx":
                main = "word/document.xml"
                pattern = r"word/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml"
                namespace = WORD
            else:
                main = None
                pattern = r"ppt/(?:slides/slide\d+|notesSlides/notesSlide\d+)\.xml"
                namespace = DRAWING
            selected = [info for info in infos if re.fullmatch(pattern, info.filename)]
            if not selected or main is not None and not any(info.filename == main for info in selected):
                reject("OFFICE_MISSING_PART", "Required Office text parts are missing.")
            selected.sort(key=lambda info: (info.filename != main, [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", info.filename)]))
            paragraphs, count = [], 0
            for info in selected:
                for paragraph in xml_paragraphs(archive, info, namespace):
                    count += len(paragraph) + 1
                    if count > MAX_TEXT:
                        reject("OFFICE_TEXT_LIMIT", "Office text exceeds the extraction limit.")
                    paragraphs.append(paragraph)
            return "\n".join(paragraphs)
    except (zipfile.BadZipFile, RuntimeError, EOFError, OSError, ValueError):
        reject("OFFICE_INVALID_ZIP", "Office ZIP is corrupt or inconsistent.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--kind", choices=("docx", "pptx"), required=True)
    args = parser.parse_args()
    data = sys.stdin.buffer.read(MAX_INPUT + 1)
    if len(data) > MAX_INPUT:
        reject("OFFICE_INPUT_LIMIT", "Office file exceeds the input size limit.")
    text = extract(data, args.kind)
    return {"ok": True, "sha256": hashlib.sha256(data).hexdigest(), "text": text}


if __name__ == "__main__":
    try:
        result = main()
    except Rejected as error:
        result = {"ok": False, "code": error.code, "message": error.message}
    # Never include parser exception details: they can contain source snippets.
    except Exception:
        result = {"ok": False, "code": "OFFICE_EXTRACTION_ERROR", "message": "Office text extraction failed."}
    sys.stdout.buffer.write((json.dumps(result, ensure_ascii=False) + "\n").encode("utf-8"))
