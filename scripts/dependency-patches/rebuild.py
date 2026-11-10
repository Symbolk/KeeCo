"""Rebuild the two reviewed npm archives with Python 3 and Git."""
import base64
import gzip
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


def pack(files, manifest, filename):
    files["package.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    tar = io.BytesIO()
    with tarfile.open(fileobj=tar, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, data in sorted(files.items()):
            info = tarfile.TarInfo("package/" + name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    with (VENDOR / filename).open("wb") as out:
        with gzip.GzipFile(filename="", fileobj=out, mode="wb", mtime=0) as gz:
            gz.write(tar.getvalue())


def build_zod():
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
    pack(files, manifest, "zod-3.25.76-keeco.1.tgz")


def build_svgr():
    files = upstream("@svgr/plugin-svgo", "8.1.0",
                     "Ywtl837OGO9pTLIN/onoWLmDQ4zFUycI1g76vuKGEz6evR/ZTJlJuz3G/fIkb6OVBJ2g0o6CGJzaEjfmEo3AHA==")
    manifest = json.loads(files["package.json"])
    # Neither published JS entry point imports this obsolete build dependency.
    for name, data in files.items():
        if name.startswith("dist/") and name.endswith((".js", ".mjs")) and b"deepmerge" in data:
            raise ValueError(f"SVGR uses deepmerge in {name}")
    del manifest["dependencies"]["deepmerge"]
    manifest["version"] = "8.1.0-keeco.1"
    pack(files, manifest, "svgr-plugin-svgo-8.1.0-keeco.1.tgz")


if __name__ == "__main__":
    build_zod()
    build_svgr()
