"""Analyze only authorized project files. Never execute project code or read build secrets."""

import json
import os
import sys
from hashlib import sha256
from pathlib import Path

config = json.loads(sys.stdin.readline())
sys.path.insert(0, config["compiler"])
from fcompiler.frontend import SUFFIXES, EXCLUDED, analyze_sources
from fcompiler.interfaces import compile_interfaces

project = Path(config["source"]).resolve(strict=True)
options = config["options"]
sources = {}
skipped = []
size = 0


def relative_path(name):
    path = Path(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or not name:
        raise ValueError("Expected a project-relative source path")
    candidate = project / path
    if candidate.resolve() != candidate:
        raise ValueError("Source path must not traverse symlinks: " + name)
    return candidate


def add(path):
    global size
    name = path.relative_to(project).as_posix()
    if name in sources or path.is_symlink() or not path.is_file():
        return
    length = path.stat().st_size
    if length > 2_000_000:
        skipped.append({"path": name, "reason": "file_size_limit"})
        return
    size += length
    if size > 30_000_000 or len(sources) >= 10000:
        raise ValueError(
            "Source budget exceeded; select narrower sourceRoots and their dependencies"
        )
    sources[name] = {
        "path": name,
        "text": path.read_text(encoding="utf8", errors="replace"),
    }


for name in options["sourceRoots"]:
    directory = relative_path(name)
    if not directory.is_dir():
        raise ValueError("Source directory missing: " + name)
    for root, dirs, files in os.walk(directory, followlinks=False):
        dirs[:] = sorted(
            d
            for d in dirs
            if not d.startswith(".")
            and d not in EXCLUDED
            and not (Path(root) / d).is_symlink()
        )
        for filename in sorted(files):
            path = Path(root) / filename
            if not filename.startswith(".") and (
                path.suffix in SUFFIXES
                or filename in ("package.json", "jsconfig.json")
                or (filename.startswith("tsconfig") and path.suffix == ".json")
            ):
                add(path)
    parent = directory
    while parent.is_relative_to(project):
        for filename in ("package.json", "tsconfig.json", "jsconfig.json"):
            add(parent / filename)
        if parent == project:
            break
        parent = parent.parent


# Source locations are analysis results for the current project session only.
# Compiled packages carry the portable runtime contract.
def source_evidence(findings):
    items = []
    seen = set()
    for evidence, fields in findings:
        path = evidence.get("path")
        line = evidence.get("start")
        if path not in sources or type(line) is not int or line < 1:
            continue
        if (path, line) in seen:
            continue
        seen.add((path, line))
        if len(items) == 24:
            return {"items": items, "truncated": True}
        lines = sources[path]["text"].splitlines()
        snippet = "\n".join(lines[max(0, line - 2):line + 1])[:2048]
        items.append({
            "kind": "source", "id": f"source-{len(items) + 1}", "path": path, "line": line,
            "text": snippet, "sha256": sha256(snippet.encode()).hexdigest(), **fields,
        })
    return {"items": items, "truncated": False}


report = analyze_sources([sources[n] for n in sorted(sources)], inventory=True)
inventory, _, catalog = compile_interfaces(report)
tools = catalog["tools"]
offset = options.get("offset", 0)
print(json.dumps({
    "coverage": inventory["coverage"],
    "tools": tools[offset:offset + 24],
    "totalTools": len(tools),
    "nextOffset": offset + 24 if len(tools) > offset + 24 else None,
    "skipped": skipped[:24],
    "sourceEvidence": source_evidence(
        (entry.get("evidence") or {}, {"method": entry.get("method"), "status": entry.get("status")})
        for entry in inventory["interfaces"]
    ),
}))
