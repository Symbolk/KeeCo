"""Reproduce the reviewed npm package directories with Python 3 and Git."""
import argparse
import base64
import hashlib
import io
import json
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
VENDOR = HERE.parent.parent / "vendor"


def upstream(name, version, integrity):
    basename = name.split("/")[-1]
    url = f"https://registry.npmjs.org/{name}/-/{basename}-{version}.tgz"
    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read()
    if base64.b64encode(hashlib.sha512(data).digest()).decode() != integrity:
        raise ValueError(f"Upstream archive checksum mismatch for {name}")
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        return {m.name.removeprefix("package/"): archive.extractfile(m).read()
                for m in archive if m.isfile() and m.name.startswith("package/")}


def materialize(files, manifest, name, check):
    files["package.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    directory = VENDOR / name
    entries = list(directory.rglob("*"))
    if directory.is_symlink() or any(p.is_symlink() for p in entries):
        raise ValueError(f"Unexpected symbolic link in {name}")
    existing = {p.relative_to(directory).as_posix() for p in entries if p.is_file()}
    extra = existing - files.keys()
    if extra:
        raise ValueError(f"Unexpected files in {name}: {sorted(extra)}")
    for path, data in files.items():
        target = directory / path
        if check:
            if not target.is_file() or target.read_bytes() != data:
                raise ValueError(f"Does not match the pinned source and patch: {target}")
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)


def build_zod(check):
    files = upstream("zod", "3.25.76",
                     "gzUt/qt81nXsFGKIFcC3YnfEAx5NkunCfnDlvuBSSFS02bcXu4Lmea0AFIUwbLWxWPx3d9p8S5QoaujKcNQxcQ==")
    manifest = json.loads(files["package.json"])
    files = {name: data for name, data in files.items()
             if name.startswith(("v3/", "index.")) or name in ("LICENSE", "README.md")}
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("v3/types.js", "v3/types.cjs"):
            path = Path(tmp) / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(files[name])
        subprocess.run(["git", "apply", str(HERE / "zod-v3.patch")], cwd=tmp, check=True)
        for name in ("v3/types.js", "v3/types.cjs"):
            files[name] = (Path(tmp) / name).read_bytes()
    # Only legacy consumers resolve this package. Modern Zod uses the registry release.
    manifest = {key: manifest[key] for key in
                ("name", "type", "license", "repository", "main", "module", "types", "sideEffects")}
    manifest["version"] = "3.25.76-keeco.1"
    manifest["exports"] = {".": {"types": "./index.d.cts", "import": "./index.js", "require": "./index.cjs"},
                           "./v3": {"types": "./v3/index.d.cts", "import": "./v3/index.js", "require": "./v3/index.cjs"},
                           "./package.json": "./package.json"}
    materialize(files, manifest, "zod-3.25.76-keeco.1", check)


def build_svgr(check):
    files = upstream("@svgr/plugin-svgo", "8.1.0",
                     "Ywtl837OGO9pTLIN/onoWLmDQ4zFUycI1g76vuKGEz6evR/ZTJlJuz3G/fIkb6OVBJ2g0o6CGJzaEjfmEo3AHA==")
    manifest = json.loads(files["package.json"])
    # Neither published JS entry point imports this obsolete build dependency.
    for name, data in files.items():
        if name.startswith("dist/") and name.endswith((".js", ".mjs")) and b"deepmerge" in data:
            raise ValueError(f"SVGR uses deepmerge in {name}")
    del manifest["dependencies"]["deepmerge"]
    manifest["version"] = "8.1.0-keeco.1"
    materialize(files, manifest, "svgr-plugin-svgo-8.1.0-keeco.1", check)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify every file without rewriting it")
    check = parser.parse_args().check
    build_zod(check)
    build_svgr(check)
