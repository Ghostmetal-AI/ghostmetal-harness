"""Extract the pinned optional compiler into a new owned directory; never install it."""
import argparse
import hashlib
import io
import json
import pathlib
import shutil
import stat
import zipfile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def stage(archive, output, lock):
    pin = json.loads(lock.read_text(encoding="utf-8"))
    data = archive.read_bytes()
    if len(data) != pin["archive"]["bytes"] or digest(data) != pin["archive"]["sha256"]:
        raise ValueError("TOOLCHAIN_ARCHIVE_IDENTITY_MISMATCH")
    if output.exists():
        raise ValueError("TOOLCHAIN_OUTPUT_MUST_BE_NEW")
    prefix = pin["archive"]["root"]
    # Extract the bytes that were verified, not a second filesystem read.
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = set()
        for entry in z.infolist():
            raw_name = entry.orig_filename
            p = pathlib.PurePosixPath(raw_name)
            if (raw_name != entry.filename or p.is_absolute() or ".." in p.parts or ":" in raw_name
                    or "\\" in raw_name or not p.parts or p.parts[0] != prefix
                    or stat.S_ISLNK(entry.external_attr >> 16)):
                raise ValueError("UNSAFE_TOOLCHAIN_ARCHIVE_ENTRY")
            key = str(p).casefold()
            if key in names:
                raise ValueError("DUPLICATE_TOOLCHAIN_ARCHIVE_ENTRY")
            names.add(key)
        output.mkdir(parents=True)
        rows = []
        for entry in z.infolist():
            p = pathlib.PurePosixPath(entry.filename)
            dest = output.joinpath(*p.parts)
            if entry.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            with z.open(entry) as src, dest.open("xb") as target:
                shutil.copyfileobj(src, target)
            rows.append({"file": str(pathlib.PurePosixPath(*p.parts[1:])),
                         "bytes": dest.stat().st_size, "sha256": digest(dest.read_bytes())})
        rows.sort(key=lambda row: row["file"])
        inventory = (json.dumps({"schema": 1, "files": rows}, ensure_ascii=False,
                                separators=(",", ":")) + "\n").encode("utf-8")
        if len(rows) != pin["inventory"]["files"] or digest(inventory) != pin["inventory"]["sha256"]:
            raise ValueError("TOOLCHAIN_INVENTORY_IDENTITY_MISMATCH")
        (output / prefix / pin["inventory"]["file"]).write_bytes(inventory)
    return {"status": "PINNED_COMPILER_EXTRACTED", "files": len(rows),
            "inventorySha256": digest(inventory), "systemInstallation": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ["archive", "output", "lock"]:
        parser.add_argument("--" + name, required=True, type=pathlib.Path)
    args = parser.parse_args()
    print(json.dumps(stage(args.archive, args.output, args.lock)))
