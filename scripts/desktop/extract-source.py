"""Extract the hash-pinned public source; materialize internal links on every OS.

No archive member can escape the fresh destination. No platform-specific
symlink privileges are needed, and no user installation is read.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import tarfile


def safe_name(name):
    if "\\" in name or ":" in name or name.startswith("/"):
        raise ValueError("UNSAFE_ARCHIVE_PATH")
    parts = PurePosixPath(name).parts
    if ".." in parts:
        raise ValueError("UNSAFE_ARCHIVE_PARENT")
    return parts


def extract(archive, destination, lock):
    content = archive.read_bytes()
    if len(content) != lock["archive"]["bytes"] or hashlib.sha256(content).hexdigest() != lock["archive"]["sha256"]:
        raise ValueError("UPSTREAM_ARCHIVE_IDENTITY_MISMATCH")
    prefix = "deepseek-harness-" + lock["commit"]
    destination = destination.resolve()
    if os.name == "nt" and not str(destination).startswith("\\\\?\\"):
        destination = Path("\\\\?\\" + str(destination))
    destination.mkdir(parents=False, exist_ok=False)
    with tarfile.open(archive, "r:gz") as source:
        members = {}
        for member in source.getmembers():
            parts = safe_name(member.name)
            if not parts or parts[0] != prefix:
                raise ValueError("UNEXPECTED_ARCHIVE_ROOT")
            relative = "/".join(parts[1:])
            if not relative:
                continue
            if relative in members or not (member.isfile() or member.isdir() or member.issym() or member.islnk()):
                raise ValueError("DUPLICATE_OR_UNSUPPORTED_ARCHIVE_ENTRY")
            members[relative] = member
        resolved = set()
        active = set()

        def materialize(relative):
            if relative in resolved:
                return
            if relative in active:
                raise ValueError("ARCHIVE_LINK_CYCLE")
            active.add(relative)
            member = members[relative]
            target = destination.joinpath(*safe_name(relative))
            target.parent.mkdir(parents=True, exist_ok=True)
            if member.isdir():
                target.mkdir(exist_ok=True)
            elif member.isfile():
                with source.extractfile(member) as reader, target.open("xb") as writer:
                    shutil.copyfileobj(reader, writer)
                os.chmod(target, member.mode & 0o777)
            else:
                if member.islnk():
                    pieces = safe_name(member.linkname)
                    if not pieces or pieces[0] != prefix:
                        raise ValueError("ARCHIVE_HARDLINK_ESCAPE")
                    link = "/".join(pieces[1:])
                else:
                    # Resolve relative link .. components, but never beyond root.
                    link_parts = list(PurePosixPath(relative).parent.parts)
                    raw = member.linkname
                    if raw.startswith("/") or "\\" in raw or ":" in raw:
                        raise ValueError("ARCHIVE_SYMLINK_ESCAPE")
                    for item in PurePosixPath(raw).parts:
                        if item == "..":
                            if not link_parts:
                                raise ValueError("ARCHIVE_SYMLINK_ESCAPE")
                            link_parts.pop()
                        elif item != ".":
                            link_parts.append(item)
                    link = "/".join(link_parts)
                if link not in members:
                    raise ValueError("ARCHIVE_LINK_TARGET_MISSING")
                materialize(link)
                link_path = destination.joinpath(*safe_name(link))
                if members[link].isdir():
                    for child in members:
                        if child.startswith(link + "/"):
                            materialize(child)
                    shutil.copytree(link_path, target)
                else:
                    shutil.copy2(link_path, target)
            active.remove(relative)
            resolved.add(relative)

        for relative in members:
            materialize(relative)
        links = [name for name, member in members.items() if member.issym() or member.islnk()]
    receipt = {"schema": 1, "upstreamCommit": lock["commit"], "archiveSha256": lock["archive"]["sha256"],
               "materializedLinks": links, "sourceEntries": len(members), "status": "PUBLIC_SOURCE_EXTRACTED"}
    (destination / "gm-source-extraction.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", required=True)
    parser.add_argument("--destination", required=True)
    parser.add_argument("--lock", required=True)
    args = parser.parse_args()
    print(json.dumps(extract(Path(args.archive), Path(args.destination), json.loads(Path(args.lock).read_text(encoding="utf-8")))))
