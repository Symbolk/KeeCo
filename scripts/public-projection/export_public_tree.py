#!/usr/bin/env python3
"""Export a reviewed file list from a single Git commit, without a checkout."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

OID = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")
COMPONENT = re.compile(r"[A-Za-z0-9._@+()-]+")
DEVICE = re.compile(r"(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?", re.I)
REGULAR = {"100644", "100755"}


def git_args(repo, *args):
    return ["git", "--no-replace-objects", "-C", str(repo), *args]


# Explicit repository/objects only; ignore an ambient checkout's GIT_DIR etc.
GIT_ENV = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
GIT_ENV["GIT_NO_LAZY_FETCH"] = "1"


def git(repo, *args):
    return subprocess.check_output(git_args(repo, *args), env=GIT_ENV)


def commit_tree(repo, commit, compare_public=False):
    if (not OID.fullmatch(commit) or git(repo, "cat-file", "-t", commit) != b"commit\n"
            or git(repo, "rev-parse", "--verify", commit).decode().strip() != commit):
        raise ValueError("supply a full, lowercase commit object ID")
    records = git(repo, "ls-tree", "-rtz", "--full-tree", commit).split(b"\0")
    directories = set()
    tree = {}
    for record in filter(None, records):
        header, path = record.split(b"\t", 1)
        mode, kind, oid = header.decode("ascii").split()
        name = os.fsdecode(path)
        if kind == "tree":
            directories.add(name)
            continue
        if name in tree:
            raise ValueError(f"duplicate Git path: {name!r}")
        tree[name] = (mode, kind, oid)
    if compare_public:
        # Git plumbing can create empty trees, which an exported directory omits.
        parents = {name.rpartition("/")[0] for name in tree.keys() | directories}
        if directories - parents:
            raise ValueError("public commit contains empty Git directories")
    return tree


def check_path(path):
    for part in path.split("/"):
        if (not COMPONENT.fullmatch(part) or part.endswith(".")
                or part.lower() in {".git", ".local", ".worktree", ".workbuddy"}
                or DEVICE.fullmatch(part)):
            raise ValueError(f"unsafe or non-portable path: {path!r}")


def read_manifest(repo, commit, manifest, tree):
    check_path(manifest)
    if "/" not in manifest:
        raise ValueError("keep the manifest in a dedicated private directory")
    policy_dir = manifest.rsplit("/", 1)[0]
    entry = tree.get(manifest)
    if not entry or entry[:2] != ("100644", "blob"):
        raise ValueError("manifest must be a committed non-executable regular file")
    data = git(repo, "cat-file", "blob", entry[2]).decode("utf-8")
    if not data.endswith("\n") or "\r" in data:
        raise ValueError("use UTF-8 TSV with LF at the end of each row")
    entries = {}
    # Register directories too: Foo/a and foo/b collide on common filesystems.
    nodes = {}
    for number, line in enumerate(data[:-1].split("\n"), 1):
        cols = line.split("\t")
        if len(cols) not in (3, 4):
            raise ValueError(f"manifest row {number}: expected 3 or 4 tab-separated fields")
        mode, oid, dest = cols[:3]
        check_path(dest)
        if dest.lower() == policy_dir.lower() or dest.lower().startswith(policy_dir.lower() + "/"):
            raise ValueError(f"private policy directory cannot be exported: {dest!r}")
        if mode not in REGULAR or not OID.fullmatch(oid) or len(oid) != len(commit):
            raise ValueError(f"invalid mode or object ID on row {number}")
        source = dest
        if len(cols) == 4:
            source = cols[3]
            if source != f"{policy_dir}/overrides/{dest}":
                raise ValueError(f"invalid replacement source for {dest!r}")
        if tree.get(source) != (mode, "blob", oid):
            raise ValueError(f"missing, changed, or non-regular source: {source!r}")
        parts = dest.split("/")
        for depth in range(1, len(parts) + 1):
            path = "/".join(parts[:depth])
            node = (path, depth == len(parts))
            previous = nodes.setdefault(path.lower(), node)
            if previous != node:
                raise ValueError(f"case or file/directory collision: {path!r} and {previous[0]!r}")
        if dest in entries:
            raise ValueError(f"duplicate export path: {dest!r}")
        entries[dest] = (mode, "blob", oid)
    return entries


def compare(entries, other):
    differences = sorted(p for p in entries.keys() | other.keys() if entries.get(p) != other.get(p))
    if differences:
        examples = ", ".join(repr(p) for p in differences[:12])
        raise ValueError(f"public tree differs at {len(differences)} paths: {examples}")


def copy_blobs(repo, entries, output):
    with subprocess.Popen(git_args(repo, "cat-file", "--batch"), stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, env=GIT_ENV) as proc:
        try:
            for name, (mode, _, oid) in entries.items():
                proc.stdin.write(oid.encode("ascii") + b"\n")
                proc.stdin.flush()
                header = proc.stdout.readline().split()
                if len(header) != 3 or header[:2] != [oid.encode("ascii"), b"blob"] or not header[2].isdigit():
                    raise ValueError(f"invalid Git blob header: {name!r}")
                remaining = int(header[2])
                digest = hashlib.new("sha1" if len(oid) == 40 else "sha256")
                digest.update(b"blob " + header[2] + b"\0")
                path = output / name
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as file:
                    while remaining:
                        chunk = proc.stdout.read(min(1024 * 1024, remaining))
                        if not chunk:
                            raise ValueError(f"incomplete Git blob: {name!r}")
                        file.write(chunk)
                        digest.update(chunk)
                        remaining -= len(chunk)
                if proc.stdout.read(1) != b"\n" or digest.hexdigest() != oid:
                    raise ValueError(f"blob integrity mismatch: {name!r}")
                path.chmod(int(mode[-3:], 8))
            proc.stdin.close()
            if proc.wait() != 0:
                raise ValueError("git cat-file failed")
        finally:
            if proc.poll() is None:
                proc.kill()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--compare-repo", type=Path)
    parser.add_argument("--compare-commit")
    args = parser.parse_args()
    if bool(args.compare_repo) != bool(args.compare_commit):
        parser.error("supply --compare-repo and --compare-commit together")
    tree = commit_tree(args.repo, args.commit)
    entries = read_manifest(args.repo, args.commit, args.manifest, tree)
    if args.compare_repo:
        compare(entries, commit_tree(args.compare_repo, args.compare_commit, compare_public=True))
    output = args.output.absolute()
    if ".." in output.parts or any(part.is_symlink() for part in output.parents):
        raise ValueError("use a physical output parent path without symlink ancestors or '..'")
    # mkdir is exclusive. Never merge into or remove an existing directory.
    output.mkdir(mode=0o700)
    try:
        copy_blobs(args.repo, entries, output)
    except BaseException:
        shutil.rmtree(output)
        raise
    print(f"Exported {len(entries)} reviewed files to {output}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Export failed: {exc}")
