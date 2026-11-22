"""Archive a qualified Windows app directory without adding local profiles."""
import hashlib
import json
import os
import pathlib
import sys
import zipfile

root, archive, manifest = map(lambda value: pathlib.Path(value).resolve(), sys.argv[1:4])
if root.name != 'win-unpacked' or root.parent.name != 'unsigned-artifacts':
    raise ValueError('UNPACKED_DIRECTORY_SCOPE_MISMATCH')
if not (root / 'GhostMetal Preview.exe').is_file() or not (root / 'resources/app.asar').is_file():
    raise ValueError('UNPACKED_DIRECTORY_INCOMPLETE')
if archive.is_relative_to(root) or manifest.is_relative_to(root):
    raise ValueError('ARCHIVE_OUTPUT_INSIDE_PAYLOAD')
if os.name == 'nt':
    root, archive, manifest = [pathlib.Path('\\\\?\\' + str(item)) for item in (root, archive, manifest)]
inventory = []
with zipfile.ZipFile(archive, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as target:
    for entry in sorted(root.rglob('*')):
        if entry.is_symlink() or getattr(entry.lstat(), 'st_file_attributes', 0) & 0x400:
            raise ValueError('UNPACKED_REPARSE_POINT_NOT_ALLOWED')
        if not entry.is_file():
            continue
        name = 'GhostMetal Preview/' + entry.relative_to(root).as_posix()
        with entry.open('rb') as source:
            digest = hashlib.file_digest(source, 'sha256').hexdigest()
        target.write(entry, name)
        inventory.append({'file': name, 'bytes': entry.stat().st_size, 'sha256': digest})
with zipfile.ZipFile(archive) as check:
    if check.testzip() is not None or len(check.infolist()) != len(inventory):
        raise ValueError('UNPACKED_ARCHIVE_INTEGRITY_FAILURE')
    for row in inventory:
        with check.open(row['file']) as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != row['sha256']:
                raise ValueError('UNPACKED_ARCHIVE_CONTENT_MISMATCH')
manifest.write_text(json.dumps({'schema': 1, 'status': 'DIRECTORY_ARCHIVE_VERIFIED',
    'scope': 'Windows unpacked preview, not an installer', 'files': inventory,
    'releaseQualified': False}, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'status': 'DIRECTORY_ARCHIVE_VERIFIED', 'files': len(inventory), 'bytes': archive.stat().st_size}))
