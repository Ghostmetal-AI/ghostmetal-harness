"""Populate this isolated venv from verified, already installed distributions.

Use only when PyPI is unavailable. This copies packages and their licenses; it
does not add the machine's entire site-packages directory to the import path.
"""
import importlib.metadata as md
import json
from pathlib import Path
import shutil
import sys
try:
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name
except ImportError:
    from pip._vendor.packaging.requirements import Requirement
    from pip._vendor.packaging.utils import canonicalize_name

destination = Path(sys.argv[1]).resolve()
destination.mkdir(parents=True, exist_ok=True)
queue = [Requirement(s) for s in ["scrapling==0.4.15", "camoufox==0.5.7", "curl_cffi==0.16.3", "browserforge", "patchright", "apify-fingerprint-datapoints", "msgspec", "anyio"]]
seen = {}
while queue:
    req = queue.pop(0)
    name = canonicalize_name(req.name)
    dist = md.distribution(req.name)
    if req.specifier and dist.version not in req.specifier:
        raise RuntimeError(f"Installed {req.name} {dist.version} does not satisfy {req.specifier}")
    old_extras = seen.get(name, {}).get("extras", [])
    extras = sorted(set(old_extras) | set(req.extras))
    if name in seen and extras == old_extras:
        continue
    for raw in dist.requires or []:
        dep = Requirement(raw)
        if dep.marker and not any(dep.marker.evaluate({"extra": e}) for e in ["", *extras]):
            continue
        queue.append(dep)
    if name not in seen:
        dist_root = Path(dist._path).parent.resolve() if getattr(dist, "_path", None) else None
        for relative in dist.files or []:
            if ".." in relative.parts or relative.is_absolute():
                continue
            located = Path(dist.locate_file(relative))
            if located.is_symlink():
                raise RuntimeError(f"Refusing symlink inside distribution {name}: {relative}")
            source = located.resolve()
            if dist_root is not None:
                try:
                    source.relative_to(dist_root)
                except ValueError as exc:
                    raise RuntimeError(f"Distribution file escapes site-packages: {relative}") from exc
            target = destination.joinpath(*relative.parts)
            if source.is_file():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
    seen[name] = {"version": dist.version, "extras": extras}
lock = destination.parent.parent / "installed-distributions.json"
lock.write_text(json.dumps(seen, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps({"copiedDistributions": len(seen), "lock": str(lock)}))
