"""Maintainer-only explicit pin refresh. Never called by Desktop or on app startup.

Resolve reviewed direct versions to binary wheels for an explicit target, then
write URL/size/SHA256 pins. Review the diff before a release. No packages execute.
"""
import argparse, concurrent.futures, hashlib, json, pathlib, subprocess, sys, urllib.request
from pip._vendor.packaging.markers import default_environment
from pip._vendor.packaging.requirements import Requirement
from pip._vendor.packaging.utils import canonicalize_name

ROOT = pathlib.Path(__file__).resolve().parents[2]
MODEL = "convaiinnovations/laya-multilingual"
REVISION = "e4e9ddf21a7b1903b7acffd8814ad4307bf63a67"
TARGETS = {
    "win32-x64-cp314": ("win_amd64", "3.14", "2.9.1+cpu"),
    "win32-x64-cp312": ("win_amd64", "3.12", "2.9.1+cpu"),
    "linux-x64-cp312": ("manylinux_2_28_x86_64", "3.12", "2.9.1+cpu"),
    "darwin-arm64-cp312": ("macosx_11_0_arm64", "3.12", "2.9.1"),
}

def get_json(url):
    with urllib.request.urlopen(url, timeout=30) as response:
        return json.load(response)

def artifact(item):
    url = item["download_info"]["url"]
    filename = urllib.parse.unquote(url.rsplit("/", 1)[1])
    digest = item["download_info"]["archive_info"].get("hashes", {}).get("sha256")
    if item["metadata"]["name"].lower() != "torch":
        release = get_json(f'https://pypi.org/pypi/{item["metadata"]["name"]}/{item["metadata"]["version"]}/json')
        selected = next(asset for asset in release["urls"] if asset["filename"] == filename)
        url, digest = selected["url"], selected["digests"]["sha256"]
    with urllib.request.urlopen(urllib.request.Request(url, method="HEAD"), timeout=30) as response:
        size = int(response.headers["Content-Length"])
    assert digest and len(digest) == 64
    return {"path": "wheels/" + filename, "url": url,
            "bytes": size, "sha256": digest,
            "package": item["metadata"]["name"], "version": item["metadata"]["version"]}

def model_assets():
    entries = get_json(f"https://huggingface.co/api/models/{MODEL}/tree/{REVISION}?recursive=true")
    assets = []
    for entry in entries:
        if entry["path"] not in {"encoder/config.json", "rl_agent_config.json", "model.safetensors",
                                "tokenizer/tokenizer.json", "tokenizer/tokenizer_config.json"}:
            continue
        url = f'https://huggingface.co/{MODEL}/resolve/{REVISION}/{entry["path"]}'
        digest = entry.get("lfs", {}).get("oid")
        if not digest:
            with urllib.request.urlopen(url, timeout=30) as response:
                content = response.read(100_000)
            assert len(content) == entry["size"]
            digest = hashlib.sha256(content).hexdigest()
        assets.append({"path": "checkpoint/" + entry["path"], "url": url,
                       "bytes": entry["size"], "sha256": digest})
    assert len(assets) == 5
    return assets

def validate_target_closure(report, target, version):
    """pip cross-platform resolution still evaluates some markers on its host.
    Do not ship a supposedly complete lock until the TARGET marker closure holds.
    """
    os_name, machine, _ = target.split("-")
    environment = default_environment()
    environment.update({"sys_platform": os_name, "platform_system": {"win32": "Windows", "linux": "Linux", "darwin": "Darwin"}[os_name],
                        "os_name": "nt" if os_name == "win32" else "posix", "platform_machine": "arm64" if machine == "arm64" else "AMD64" if os_name == "win32" else "x86_64",
                        "python_version": version, "python_full_version": version + ".0", "extra": ""})
    versions = {canonicalize_name(item["metadata"]["name"]): item["metadata"]["version"] for item in report["install"]}
    for item in report["install"]:
        for text in item["metadata"].get("requires_dist", []):
            dependency = Requirement(text)
            if dependency.marker and not dependency.marker.evaluate(environment):
                continue
            actual = versions.get(canonicalize_name(dependency.name))
            if actual is None or actual not in dependency.specifier:
                raise ValueError(f"Incomplete target lock: {target}: {item['metadata']['name']} requires {text}")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", choices=TARGETS, action="append", required=True)
    args = parser.parse_args()
    folder = ROOT / ".build" / "laya-review"
    folder.mkdir(parents=True, exist_ok=True)
    output = ROOT / "plugins" / "ghostmetal-laya" / "pins.json"
    pins = json.loads(output.read_text(encoding="utf-8")) if output.exists() else {
        "schema": 1, "layaVersion": "0.4.30", "license": "Apache-2.0",
        "source": "https://github.com/NandhaKishorM/laya/tree/v0.4.30",
        "checkpoint": {"repo": MODEL, "revision": REVISION, "assets": model_assets()}, "runtimes": {}}
    for target in args.target:
        platform, version, torch = TARGETS[target]
        report = folder / (target + ".json")
        command = [sys.executable, "-m", "pip", "--isolated", "--cache-dir", str(folder / "pip-cache"),
                   "install", "--dry-run", "--ignore-installed", "--only-binary=:all:",
                   "--platform", platform, "--python-version", version, "--implementation", "cp",
                   "--report", str(report), "--index-url", "https://pypi.org/simple"]
        if "+cpu" in torch:
            command += ["--extra-index-url", "https://download.pytorch.org/whl/cpu"]
        if platform.startswith("manylinux"):
            command += ["--platform", "manylinux_2_17_x86_64", "--platform", "manylinux2014_x86_64"]
        subprocess.run(command + ["laya==0.4.30", "vegaml==0.15.0", "torch==" + torch], check=True)
        resolved = json.loads(report.read_text(encoding="utf-8"))
        validate_target_closure(resolved, target, version)
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            assets = list(pool.map(artifact, resolved["install"]))
        pins["runtimes"][target] = {"python": version, "flavor": "cpu", "assets": assets,
                                      "nativeQualified": False}
        output.write_text(json.dumps(pins, indent=2) + "\n", encoding="utf-8")

if __name__ == "__main__":
    main()
