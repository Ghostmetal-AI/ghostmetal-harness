"""Maintainer-only wheel resolution. Never invoked by Desktop or end users."""
import argparse, concurrent.futures, json, pathlib, subprocess, sys, urllib.parse, urllib.request
from pip._vendor.packaging.markers import default_environment
from pip._vendor.packaging.requirements import Requirement
from pip._vendor.packaging.utils import canonicalize_name

ROOT = pathlib.Path(__file__).resolve().parents[2]
TARGETS = {
    "win-x64": ("win32", "AMD64", ["win_amd64"]),
    "linux-x64": ("linux", "x86_64", ["manylinux_2_28_x86_64", "manylinux_2_17_x86_64", "manylinux2014_x86_64"]),
    "mac-arm64": ("darwin", "arm64", ["macosx_13_0_arm64", "macosx_11_0_arm64", "macosx_11_0_universal2"]),
    "mac-x64": ("darwin", "x86_64", ["macosx_13_0_x86_64", "macosx_10_15_x86_64", "macosx_10_13_x86_64", "macosx_10_13_universal2"]),
}
REQUIRES = ["pypdfium2==5.15.2", "Pillow==12.3.0", "scrapling[fetchers]==0.4.15"]

def get_json(url):
    with urllib.request.urlopen(url, timeout=45) as response:
        return json.load(response)

def artifact(item):
    metadata = item["metadata"]
    filename = urllib.parse.unquote(item["download_info"]["url"].rsplit("/", 1)[1])
    release = get_json(f'https://pypi.org/pypi/{metadata["name"]}/{metadata["version"]}/json')
    asset = next(asset for asset in release["urls"] if asset["filename"] == filename)
    assert filename.endswith(".whl") and asset["url"].startswith("https://files.pythonhosted.org/")
    assert item["download_info"]["archive_info"]["hashes"]["sha256"] == asset["digests"]["sha256"]
    return {"path": "wheels/" + filename, "url": asset["url"], "bytes": asset["size"],
            "sha256": asset["digests"]["sha256"], "package": metadata["name"], "version": metadata["version"],
            "licenseExpression": metadata.get("license_expression"),
            "metadataSource": f'https://pypi.org/pypi/{metadata["name"]}/{metadata["version"]}/json'}

def resolve(target, folder):
    platform, machine, wheel_platforms = TARGETS[target]
    report = folder / (target + ".json")
    command = [sys.executable, "-m", "pip", "--isolated", "--cache-dir", str(folder / (target + "-cache")),
               "install", "--dry-run", "--ignore-installed", "--only-binary=:all:", "--python-version", "3.12",
               "--implementation", "cp", "--report", str(report), "--index-url", "https://pypi.org/simple",
               "--constraint", str(ROOT / "plugins/ghostmetal-workbench/web/requirements.lock.txt")]
    for wheel_platform in wheel_platforms:
        command += ["--platform", wheel_platform]
    subprocess.run(command + REQUIRES, check=True, stdout=subprocess.DEVNULL)
    resolved = json.loads(report.read_text(encoding="utf-8"))
    environment = default_environment()
    environment.update({"sys_platform": platform, "platform_system": {"win32":"Windows", "linux":"Linux", "darwin":"Darwin"}[platform],
                        "platform_machine": machine, "os_name": "nt" if platform == "win32" else "posix",
                        "python_version": "3.12", "python_full_version": "3.12.14"})
    installed = {canonicalize_name(item["metadata"]["name"]): item["metadata"]["version"] for item in resolved["install"]}
    for item in resolved["install"]:
        extras = ["", *(item.get("requested_extras") or [])]
        if canonicalize_name(item["metadata"]["name"]) == "scrapling": extras.append("fetchers")
        for raw in item["metadata"].get("requires_dist", []):
            requirement = Requirement(raw)
            if requirement.marker and not any(requirement.marker.evaluate({**environment, "extra": extra}) for extra in extras): continue
            version = installed.get(canonicalize_name(requirement.name))
            if version is None or version not in requirement.specifier:
                raise ValueError(f"Incomplete target closure: {target}: {raw}")
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        assets = sorted(pool.map(artifact, resolved["install"]), key=lambda row: row["package"].lower())
    return target, {"python": "3.12", "assets": assets, "nativeQualified": False}

def main():
    parser = argparse.ArgumentParser(); parser.add_argument("--target", choices=TARGETS, action="append", required=True)
    args = parser.parse_args(); folder = ROOT / ".build/python-worker-pins"; folder.mkdir(parents=True, exist_ok=True)
    output = ROOT / "packaging/python-worker-deps.json"
    pins = json.loads(output.read_text()) if output.exists() else {"schema": 1, "requires": REQUIRES, "source": "PyPI release JSON and matching wheel SHA256", "targets": {}}
    pins["requires"] = REQUIRES
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for target, result in pool.map(lambda target: resolve(target, folder), args.target):
            pins["targets"][target] = result
            print(target, len(result["assets"]), sum(a["bytes"] for a in result["assets"]), flush=True)
            output.write_text(json.dumps(pins, indent=2) + "\n", encoding="utf-8")

if __name__ == "__main__": main()
