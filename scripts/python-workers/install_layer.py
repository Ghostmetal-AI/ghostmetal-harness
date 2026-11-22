"""Build-only extraction of hash-pinned wheels; no setup hooks or pip scripts."""
import argparse, hashlib, json, os, pathlib, stat, zipfile


def native(file):
    file = pathlib.Path(file).resolve()
    if os.name == 'nt' and not str(file).startswith('\\\\?\\'):
        return pathlib.Path('\\\\?\\UNC\\' + str(file)[2:] if str(file).startswith('\\\\') else '\\\\?\\' + str(file))
    return file


def digest(file):
    with file.open("rb") as stream: return hashlib.file_digest(stream, "sha256").hexdigest()


def install(pins_file, target, wheel_root, destination):
    pins_file, wheel_root, destination = map(native, (pins_file, wheel_root, destination))
    raw = pins_file.read_bytes(); pins = json.loads(raw)
    spec = pins["targets"][target]
    if pins.get("schema") != 1 or destination.exists(): raise ValueError("LAYER_DESTINATION_OR_MANIFEST_INVALID")
    destination.mkdir(parents=True)
    site = destination / "site-packages"; site.mkdir()
    for asset in spec["assets"]:
        name = pathlib.PurePosixPath(asset["path"])
        if name.is_absolute() or ".." in name.parts or "\\" in asset["path"] or ":" in asset["path"]: raise ValueError("UNSAFE_WHEEL_PATH")
        wheel = wheel_root.joinpath(*name.parts)
        if wheel.is_symlink() or wheel.stat().st_size != asset["bytes"] or digest(wheel) != asset["sha256"]: raise ValueError("WHEEL_INTEGRITY_FAILED")
        with zipfile.ZipFile(wheel) as archive:
            if sum(item.file_size for item in archive.infolist()) > 2_000_000_000: raise ValueError("WHEEL_EXPANSION_LIMIT")
            for info in archive.infolist():
                name = pathlib.PurePosixPath(info.filename)
                if name.is_absolute() or ".." in name.parts or "\\" in info.filename or ":" in info.filename or stat.S_ISLNK(info.external_attr >> 16): raise ValueError("UNSAFE_WHEEL_MEMBER")
                if info.file_size > 256_000_000: raise ValueError("WHEEL_MEMBER_LIMIT")
                if info.is_dir(): continue
                parts = name.parts
                if parts[0].endswith(".data"):
                    if len(parts) < 3: raise ValueError("INVALID_WHEEL_SCHEME")
                    if parts[1] in ("scripts", "headers"): continue  # No command entrypoints are installed.
                    if parts[1] not in ("purelib", "platlib"): raise ValueError("UNSUPPORTED_WHEEL_SCHEME")
                    parts = parts[2:]
                file = site.joinpath(*parts); data = archive.read(info)
                if file.exists():
                    if file.read_bytes() != data: raise ValueError("WHEEL_FILE_COLLISION")
                    continue
                file.parent.mkdir(parents=True, exist_ok=True); file.write_bytes(data)
                # Playwright's included driver is only an optional dependency;
                # preserve its wheel mode without executing or downloading a browser.
                mode = (info.external_attr >> 16) & 0o777
                if mode: file.chmod(mode & 0o755)
    files = [{"path": file.relative_to(destination).as_posix(), "bytes": file.stat().st_size, "sha256": digest(file)}
             for file in sorted(destination.rglob("*")) if file.is_file()]
    licenses = [row["path"] for row in files if any(word in row["path"].lower() for word in ("license", "licence", "notice", "copying"))]
    if not any("pypdfium2" in name and ("license" in name.lower() or "licence" in name.lower()) for name in licenses): raise ValueError("PDFIUM_LICENSE_MISSING")
    manifest = {"schema": 1, "target": target, "python": spec["python"], "lockSha256": hashlib.sha256(raw).hexdigest(),
                "packages": [{key: asset[key] for key in ("package", "version", "sha256", "url")} for asset in spec["assets"]],
                "licenses": licenses, "files": files, "browserDownloaded": False, "modelDownloaded": False}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return {"target": target, "packages": len(spec["assets"]), "files": len(files), "bytes": sum(row["bytes"] for row in files), "licenses": len(licenses), "lockSha256": manifest["lockSha256"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("pins", "target", "wheel-root", "destination"): parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    print(json.dumps(install(pathlib.Path(args.pins), args.target, pathlib.Path(args.wheel_root), pathlib.Path(args.destination))))
