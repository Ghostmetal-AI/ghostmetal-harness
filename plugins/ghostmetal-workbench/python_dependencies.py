"""Activate only the immutable GM worker layer beside this application.

No discovery in homes, environment-supplied directories, or user site-packages.
The complete installed layer is verified before it enters the import path.
"""
import hashlib
import json
import os
import pathlib
import platform
import sys


def _files(root):
    found = {}
    for file in root.rglob("*"):
        if file.is_symlink():
            raise RuntimeError("GM_PYTHON_LAYER_LINK_REFUSED")
        if file.is_file():
            relative = file.relative_to(root).as_posix()
            if relative != "manifest.json": found[relative] = file
    return found


def verify_layer(root):
    root = pathlib.Path(root)
    if root.is_symlink() or root.parent.is_symlink() or not root.is_dir():
        raise RuntimeError("GM_PYTHON_LAYER_UNAVAILABLE")
    if os.name == 'nt' and not str(root).startswith('\\\\?\\'):
        root = root.resolve()
        root = pathlib.Path('\\\\?\\UNC\\' + str(root)[2:] if str(root).startswith('\\\\') else '\\\\?\\' + str(root))
    manifest_file = root / "manifest.json"
    if manifest_file.is_symlink() or manifest_file.stat().st_size > 8_000_000:
        raise RuntimeError("GM_PYTHON_LAYER_MANIFEST_INVALID")
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    target = {"win32": "win", "darwin": "mac", "linux": "linux"}.get(sys.platform)
    arch = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(platform.machine().lower())
    if manifest.get("schema") != 1 or manifest.get("target") != f"{target}-{arch}" or manifest.get("python") != f"{sys.version_info.major}.{sys.version_info.minor}":
        raise RuntimeError("GM_PYTHON_LAYER_TARGET_MISMATCH")
    listed = manifest.get("files")
    if not isinstance(listed, list) or not listed:
        raise RuntimeError("GM_PYTHON_LAYER_MANIFEST_INVALID")
    actual = _files(root)
    if len(actual) != len(listed) or set(actual) != {row.get("path") for row in listed}:
        raise RuntimeError("GM_PYTHON_LAYER_INVENTORY_MISMATCH")
    for row in listed:
        file = actual[row["path"]]
        if file.stat().st_size != row.get("bytes"):
            raise RuntimeError("GM_PYTHON_LAYER_INTEGRITY_FAILED")
        with file.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != row.get("sha256"):
                raise RuntimeError("GM_PYTHON_LAYER_INTEGRITY_FAILED")
    return root / "site-packages"


def activate():
    install_root = pathlib.Path(__file__).resolve().parents[2]
    parent = install_root.parent
    packaged = parent.name in ("app.asar", "app.asar.unpacked")
    resources = parent.parent if packaged else parent
    layer = resources / "runtime" / "gm-python-workers"
    if not layer.exists():
        if packaged: raise RuntimeError("GM_PYTHON_LAYER_UNAVAILABLE")
        return False  # Source checkout / explicitly provisioned development Python.
    site = verify_layer(layer)
    sys.path.insert(0, str(site))
    return True
