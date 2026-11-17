"""Analyze only authorized project files. Never execute project code or read build secrets."""

import json
import os
import re
import sys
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
build_files = set()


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
            if filename == "Dockerfile" or filename.startswith("Dockerfile."):
                if (
                    not path.is_symlink()
                    and path.is_file()
                    and path.stat().st_size <= 128_000
                ):
                    build_files.add(path)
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
    for evidence, fields in findings:
        path = evidence.get("path")
        line = evidence.get("start")
        if path not in sources or type(line) is not int or line < 1:
            continue
        if len(items) == 24:
            return {"items": items, "truncated": True}
        items.append({"path": path, "line": line, **fields})
    return {"items": items, "truncated": False}


# Resolve single-entry workspace packages from their static build declaration.
# More complex bundles still require an explicit mapping from the project.
if options.get("mode") == "web":
    from fcompiler.ui_graph import build_ui_graph
    from hashlib import sha256

    report = analyze_sources([sources[n] for n in sorted(sources)], inventory=True)
    graph = build_ui_graph(report)
    # Ship control names and stable IDs only. Paths, source and request data stay on the producer.
    controls = []
    counts = {}
    findings = []
    for el in graph["elements"]:
        label = el.get("semantic_name")
        if el["kind"] not in ("input", "button") or not label or len(label) > 128:
            continue
        page = sha256(el["page_id"].encode()).hexdigest()[:24]
        controls.append({**{k: el[k] for k in ("element_id", "kind", "identity", "identity_strength", "semantic_name")}, "page_id": page})
        counts[page] = counts.get(page, 0) + 1
        if not config.get("output"):
            findings.append((el.get("evidence") or el.get("source") or {},
                             {"kind": el["kind"], "label": label}))
    coverage = {"pages": len(counts), "controls": len(controls), "sourceFiles": len(report["source_sha256"])}
    discovery = {}
    if not config.get("output"):
        discovery["sourceEvidence"] = source_evidence(findings)
    if not controls:
        print(json.dumps({"status": "no_supported_operations", "mode": "web", "pages": 0, "coverage": coverage, **discovery}))
        sys.exit(0)
    if len(controls) > 12000:
        raise ValueError("Select a narrower frontend directory for page compilation")
    if config.get("output"):
        target = Path(config["output"])
        target.mkdir(parents=True)
        public = {"schema": graph["schema"], "elements": controls, "pages": [{"page_id": p} for p in counts], "events": [], "requests": [], "edges": []}
        (target / "catalog.json").write_text(json.dumps(public, ensure_ascii=False) + "\n")
    print(json.dumps({"coverage": coverage, "pages": len(counts), "sourceHashes": report["source_sha256"], "exports": ["web_inspect", "web_menu", "web_search"], **discovery}))
    sys.exit(0)


def workspace_bindings():
    entries = {}
    ambiguous = set()
    for name, document in sources.items():
        if Path(name).name != "package.json":
            continue
        try:
            manifest = json.loads(document["text"])
        except ValueError:
            continue
        if not isinstance(manifest, dict) or not isinstance(
            manifest.get("scripts"), dict
        ):
            continue
        package = manifest.get("name")
        if not isinstance(package, str) or not package or manifest["scripts"].get("build") != "tsdown":
            continue
        parent = Path(name).parent
        config_file = sources.get((parent / "tsdown.config.ts").as_posix())
        if not config_file:
            continue
        declaration = re.fullmatch(
            r"""\s*import\s*\{\s*defineConfig\s*\}\s*from\s*["']tsdown["'];?\s*"""
            r"""export\s+default\s+defineConfig\(\s*\{([^{}]*)\}\s*\);?\s*""",
            config_file["text"],
            re.DOTALL,
        )
        if not declaration or "..." in declaration[1]:
            continue
        fields = declaration[1]
        entry = re.findall(
            r"""(?:^|,)\s*entry\s*:\s*\[\s*["']([\w./-]+)["']\s*\]\s*(?=,|$)""", fields
        )
        if len(entry) != 1:
            continue
        target = (parent / entry[0]).as_posix()
        if target not in sources:
            continue
        if package in entries:
            ambiguous.add(package)
        entries[package] = target
    return {k: v for k, v in entries.items() if k not in ambiguous}


def public_build_defaults():
    # Use empty same-origin frontend defaults only when the build recipe
    # explicitly forwards that ARG into ENV. Never load dotenv or host secrets.
    values = {}
    for path in sorted(build_files):
        args = {}
        for line in path.read_text(encoding="utf8", errors="replace").splitlines():
            if re.match(r"^\s*FROM\s", line, re.IGNORECASE):
                args.clear()
            arg = re.fullmatch(
                r"\s*ARG\s+((?:VITE_|NEXT_PUBLIC_|REACT_APP_)[A-Z0-9_]+)(?:=(.*))?\s*",
                line,
            )
            if arg:
                args[arg[1]] = arg[2]
            env = re.fullmatch(r"\s*ENV\s+([A-Z0-9_]+)=\$\{?([A-Z0-9_]+)\}?\s*", line)
            if env and env[1] == env[2] and env[1] in args:
                values.setdefault(env[1], set()).add(args[env[1]])
    return {
        key: "" for key, seen in values.items() if seen and seen <= {"", '""', "''"}
    }


bindings = {**workspace_bindings(), **(options.get("moduleBindings") or {})}
defines = {**public_build_defaults(), **(options.get("defines") or {})}
for target in bindings.values():
    if relative_path(target).relative_to(project).as_posix() not in sources:
        raise ValueError("Module binding must be a file in sourceRoots: " + target)
report = analyze_sources(
    [sources[n] for n in sorted(sources)],
    inventory=True,
    defines=defines,
    module_bindings=bindings,
)
report["skipped_files"] = skipped
inventory, _, catalog = compile_interfaces(report)
segment = r"(?:[A-Za-z0-9_~-][A-Za-z0-9._~-]*|\{[A-Za-z_]\w*\})"
route = re.compile("/" + segment + "(?:/" + segment + ")*/?", re.ASCII)


def supported(tool):
    req = tool["request"]
    path = req.get("path", "")
    return (
        set(req) == {"method", "path"}
        and req["method"] == "GET"
        and len(path) <= 2048
        and route.fullmatch(path)
        and tool.get("response") == {"fields": {"data": ""}, "mode": "auto"}
        and set(tool["inputSchema"].get("properties", {}))
        == set(re.findall(r"\{(\w+)\}", path))
    )


tools = [tool for tool in catalog["tools"] if supported(tool)]
paths = sorted({t["request"]["path"] for t in tools})
summary = {
    "coverage": inventory["coverage"],
    "paths": paths,
    "buildSettings": {"defines": defines, "moduleBindings": bindings},
}
if not config.get("output"):
    findings = (
        (entry.get("evidence") or {},
         {"kind": "request", "method": entry.get("method"), "status": entry.get("status")})
        for entry in inventory["interfaces"]
    )
    summary["sourceEvidence"] = source_evidence(findings)
if config.get("output"):
    selected = set(options.get("paths") or paths)
    if not selected.issubset(paths):
        raise ValueError(
            "Selected GET path was not extracted: "
            + ", ".join(sorted(selected - set(paths)))
        )
    tools = [t for t in tools if t["request"]["path"] in selected]
    if not tools:
        print(json.dumps({"status": "no_supported_operations", "mode": "api", **summary}))
        sys.exit(0)
    if len(tools) > 128:
        raise ValueError(
            "More than 128 supported tools; use klein.inspect with discover and select paths"
        )
    # Keep source evidence on the producer. The transferable contract needs only
    # wire arguments and response shapes, independent of checkout or site.
    published = []
    for tool in tools:
        entry = {
            k: tool[k]
            for k in ("name", "inputSchema", "outputSchema", "request", "response")
        }
        entry["description"] = (
            "Read " + tool["request"]["path"] + " from the authorized site."
        )
        published.append(entry)
    catalog = {"schema": catalog["schema"], "api": {"prefix": "/"}, "tools": published}
    directory = Path(config["output"])
    directory.mkdir(parents=True)
    (directory / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n"
    )
    summary.update(
        sourceHashes=report["source_sha256"], exports=[t["name"] for t in tools]
    )
print(json.dumps(summary))
