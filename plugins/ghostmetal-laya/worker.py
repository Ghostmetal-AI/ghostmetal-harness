"""Offline JSONL advisory process. No shell, file tools, MCP, or action permissions.

Install/probe happens only after explicit settings actions. The worker reads a
single current-message string; it never reads chat histories or attachments.
"""
import argparse, contextlib, hashlib, json, os, pathlib, platform, shutil, stat, sys, sysconfig, time, zipfile

def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)

def reject_links(root, file, checked=None):
    at = pathlib.Path(file)
    root = pathlib.Path(root)
    if not at.absolute().is_relative_to(root.absolute()):
        raise ValueError("PATH_OUTSIDE_OWNED_CACHE")
    while True:
        if checked is not None and at in checked:
            break
        try:
            info = at.lstat()
            if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
                raise ValueError("CACHE_LINK_REFUSED")
            if checked is not None and stat.S_ISDIR(info.st_mode):
                checked.add(at)
        except FileNotFoundError:
            pass
        if at == root:
            break
        at = at.parent

def devices(torch):
    found = [{"id": "cpu", "name": "CPU"}]
    if torch.cuda.is_available():
        for number in range(torch.cuda.device_count()):
            found.append({"id": "cuda:" + str(number), "name": torch.cuda.get_device_name(number)})
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        found.append({"id": "mps", "name": "Apple GPU (MPS)"})
    if hasattr(torch, "xpu") and torch.xpu.is_available():
        for number in range(torch.xpu.device_count()):
            found.append({"id": "xpu:" + str(number), "name": torch.xpu.get_device_name(number)})
    return found

def verify_runtime(root, pins, target):
    """Check every installed package byte against pinned wheels with bounded I/O.

    Directory entries are read once per directory, rather than issuing an extra
    lstat for each of tens of thousands of files. This remains an integrity check,
    not protection against an administrator changing files while they are read.
    """
    from concurrent.futures import ThreadPoolExecutor
    site = pathlib.Path(sysconfig.get_path("purelib"))
    if not site.resolve().is_relative_to((root / "runtime").resolve()):
        raise ValueError("RUNTIME_OUTSIDE_OWNED_ENVIRONMENT")
    checked, directories = set(), {}

    def installed_file(relative):
        installed = site / relative
        parent = installed.parent
        if parent not in directories:
            reject_links(site, parent, checked)
            with os.scandir(parent) as entries:
                directories[parent] = {entry.name: entry for entry in entries}
        entry = directories[parent].get(installed.name)
        if entry is None or entry.is_symlink() or not entry.is_file(follow_symlinks=False):
            raise ValueError("INSTALLED_FILE_NOT_REGULAR")
        if os.name == "nt" and getattr(entry.stat(follow_symlinks=False), "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
            raise ValueError("CACHE_LINK_REFUSED")
        return installed

    def compare(job):
        archive, info, installed = job
        with archive.open(info) as source, installed.open("rb") as actual:
            if hashlib.file_digest(source, "sha256").digest() != hashlib.file_digest(actual, "sha256").digest():
                raise ValueError("INSTALLED_RUNTIME_INTEGRITY_FAILED")

    with ThreadPoolExecutor(max_workers=8) as pool:
        for asset in pins["runtimes"][target]["assets"]:
            started = time.monotonic()
            wheel = root / asset["path"]
            reject_links(root, wheel, checked)
            with wheel.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != asset["sha256"]:
                    raise ValueError("WHEEL_INTEGRITY_FAILED")
            count, jobs = 0, []
            with zipfile.ZipFile(wheel) as archive:
                for info in archive.infolist():
                    name = info.filename
                    if info.is_dir() or ".dist-info/" in name:
                        continue
                    if ".data/" in name:
                        _, kind, name = name.split("/", 2)
                        if kind not in {"purelib", "platlib"}:
                            continue
                    relative = pathlib.PurePosixPath(name)
                    if relative.is_absolute() or ".." in relative.parts or any(":" in p for p in relative.parts):
                        raise ValueError("UNSAFE_WHEEL_MEMBER")
                    jobs.append((archive, info, installed_file(name)))
                    count += 1
                    if len(jobs) == 128:
                        list(pool.map(compare, jobs))
                        jobs.clear()
                if jobs:
                    list(pool.map(compare, jobs))
            print("Verified pinned runtime package: " + asset.get("package", asset["path"]) +
                  " files=" + str(count) + " elapsedMs=" + str(round((time.monotonic() - started) * 1000)), file=sys.stderr, flush=True)

def checkpoint_view(root, pins):
    """Keep immutable downloaded originals; Laya normalizes tokenizer config itself."""
    view = root / "loader-checkpoint"
    reject_links(root, view)
    view.mkdir(exist_ok=True)
    hashes = {}
    for asset in pins["checkpoint"]["assets"]:
        relative = asset["path"].removeprefix("checkpoint/")
        source = root / asset["path"]
        reject_links(root, source)
        # Parent verified all artifact sizes/hashes before launching. Verify again
        # at the actual model loader boundary before copying/linking anything.
        if source.is_symlink() or source.stat().st_size != asset["bytes"]:
            raise ValueError("CHECKPOINT_INTEGRITY_FAILED")
        with source.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != asset["sha256"]:
                raise ValueError("CHECKPOINT_INTEGRITY_FAILED")
        target = view / relative
        reject_links(root, target)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.is_symlink():
            raise ValueError("CHECKPOINT_SYMLINK_REFUSED")
        if target.exists():
            target.unlink()
        if relative == "tokenizer/tokenizer_config.json":
            shutil.copyfile(source, target)
        else:
            os.link(source, target)  # owned cache, same volume; never a user weight cache
        hashes[relative] = asset["sha256"]
    return view, hashes

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["identity", "probe", "serve"])
    parser.add_argument("--root")
    parser.add_argument("--pins")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--target")
    args = parser.parse_args()
    if args.mode == "identity":
        emit({"python": f"{sys.version_info.major}.{sys.version_info.minor}", "executable": sys.executable,
              "implementation": platform.python_implementation(), "machine": platform.machine()})
        return
    root = pathlib.Path(args.root)
    pins = json.loads(pathlib.Path(args.pins).read_text(encoding="utf-8"))
    verify_runtime(root, pins, args.target)
    with contextlib.redirect_stdout(sys.stderr):
        import torch
        import laya
        torch.set_num_threads(2)
        available = devices(torch)
    if args.mode == "probe":
        emit({"devices": available, "layaVersion": laya.__version__, "torchVersion": torch.__version__})
        return
    chosen = args.device
    if chosen == "auto":
        chosen = next((device["id"] for device in available if device["id"] != "cpu"), "cpu")
    if chosen not in {device["id"] for device in available}:
        raise ValueError("REQUESTED_DEVICE_UNAVAILABLE")
    if laya.__version__ != pins["layaVersion"]:
        raise ValueError("RUNTIME_VERSION_MISMATCH")
    questions = {"route": {"type": "choice", "instructions": "Which specialist best matches the user's request? This is an advisory category, never authorization to act.",
                           "criteria": {"coding": "Software engineering, code, debugging, tests", "documents": "Writing and editing documents, spreadsheets, presentations",
                                        "research": "Finding sources and answering research questions", "images": "Creating or editing images", "general": "Other conversation or unclear request"}}}
    started = time.monotonic()
    with contextlib.redirect_stdout(sys.stderr):
        view, hashes = checkpoint_view(root, pins)
        # A dedicated worker can use its verified checkpoint as cwd. This keeps
        # upstream's slash-separated relative digest paths valid on Windows:
        # mixed '/' paths below a \\?\ prefix are not normalized by Win32.
        # It also avoids passing mixed native/POSIX paths to tokenizer loaders.
        os.chdir(view)
        agent = laya.Agent(".", device=chosen, expected_sha256=hashes, backend="eager")
        # Explicit Start qualifies one real forward on synthetic text before the
        # UI says ready. It is never an app-start/background user-chat warmup.
        agent.predict("Explain a Python exception.", questions)
    actual = str(agent.device)
    if actual != chosen:
        raise ValueError("DEVICE_CHANGED_DURING_LOAD")
    emit({"type": "ready", "actualDevice": actual, "requestedDevice": args.device,
          "devices": available, "loadMs": round((time.monotonic() - started) * 1000), "layaVersion": laya.__version__})
    for raw in sys.stdin:
        if len(raw.encode("utf-8")) > 20000:
            raise ValueError("REQUEST_TOO_LARGE")
        request = json.loads(raw)
        text = request.get("text")
        if request.get("type") != "advice" or not isinstance(text, str) or not 1 <= len(text) <= 4000:
            emit({"id": request.get("id"), "error": "INVALID_ADVISORY_REQUEST"})
            continue
        started = time.monotonic()
        try:
            with contextlib.redirect_stdout(sys.stderr):
                if len(agent.tok.encode(text, add_special_tokens=False)) > 512:
                    emit_to = {"id": request["id"], "error": "INPUT_EXCEEDS_ADVISORY_BUDGET"}
                    result = None
                else:
                    emit_to = None
                    result = agent.predict(text, questions)
            if emit_to:
                emit(emit_to)
                continue
            choice = result["answers"]["route"]["choice"]
            if choice not in questions["route"]["criteria"]:
                raise ValueError("INVALID_ROUTE")
            # Any input truncation abstains, rather than routing a clipped user instruction.
            if result.get("usage", {}).get("truncated"):
                emit({"id": request["id"], "error": "INPUT_EXCEEDS_MODEL_CONTEXT"})
            else:
                emit({"id": request["id"], "route": choice, "actualDevice": str(agent.device),
                      "elapsedMs": round((time.monotonic() - started) * 1000)})
        except Exception as error:
            emit({"id": request["id"], "error": type(error).__name__})

if __name__ == "__main__":
    main()
