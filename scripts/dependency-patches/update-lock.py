"""Update selected public dependencies when the lock uses local npm tarball overrides."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def resolve_overrides(overrides, workspace):
    for name, spec in overrides.items():
        if isinstance(spec, dict):
            resolve_overrides(spec, workspace)
        elif spec.startswith("file:vendor/"):
            overrides[name] = "file:" + str((workspace / spec[5:]).resolve(strict=True))


def update(packages, workspace):
    lock = ROOT / "package-lock.json"
    original = lock.read_bytes()
    inputs = {ROOT / "package.json": (ROOT / "package.json").read_bytes(),
              ROOT / ".npmrc": (ROOT / ".npmrc").read_bytes()}
    manifest = json.loads(inputs[ROOT / "package.json"])
    for pattern in manifest["workspaces"]:
        for source in ROOT.glob(pattern + "/package.json"):
            inputs[source] = source.read_bytes()
    for source, data in inputs.items():
        dest = workspace / source.relative_to(ROOT)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    shutil.copytree(ROOT / "vendor", workspace / "vendor")
    (workspace / lock.name).write_bytes(original)
    resolve_overrides(manifest["overrides"], workspace)
    (workspace / "package.json").write_text(json.dumps(manifest), encoding="utf-8")

    npm = shutil.which("npm")
    if npm is None:
        raise RuntimeError("npm is missing from PATH")
    subprocess.run([npm, "update", "--package-lock-only", "--ignore-scripts",
                    "--no-audit", "--no-fund", *packages], cwd=workspace, check=True)
    updated = json.loads((workspace / lock.name).read_bytes())
    for entry in updated["packages"].values():
        spec = entry.get("resolved", "")
        if spec.startswith("file:"):
            archive = (workspace / spec[5:]).resolve(strict=True)
            relative = archive.relative_to(workspace)
            if relative.parent != Path("vendor") or archive.suffix != ".tgz":
                raise ValueError(f"Unexpected local dependency: {relative}")
            digest = base64.b64encode(hashlib.sha512((ROOT / relative).read_bytes()).digest()).decode()
            if entry.get("integrity") != "sha512-" + digest:
                raise ValueError(f"Archive integrity mismatch: {relative}")
            entry["resolved"] = "file:" + relative.as_posix()

    output = (json.dumps(updated, ensure_ascii=False, indent=2) + "\n").encode()
    if str(workspace).encode() in output:
        raise ValueError("The generated lockfile includes a temporary path")
    if lock.read_bytes() != original or any(path.read_bytes() != data for path, data in inputs.items()):
        raise RuntimeError("The lockfile or a workspace input changed during the update. Run the update again.")
    if output != original:
        with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as temp:
            staged = Path(temp.name)
        try:
            staged.write_bytes(output)
            shutil.copymode(lock, staged)
            os.replace(staged, lock)
        finally:
            staged.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packages", nargs="+", help="npm package names to update")
    names = parser.parse_args().packages
    if not all(re.fullmatch(r"(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*", n) for n in names):
        parser.error("Specify package names without versions or switches")
    with tempfile.TemporaryDirectory(prefix="keeco-update-lock-") as directory:
        update(names, Path(directory).resolve())
