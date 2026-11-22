"""Freeze a deterministic diagnostic subset BEFORE observing model results."""
from __future__ import annotations
import argparse
import hashlib
import json
import re
import shlex
import subprocess
import tomllib
from pathlib import Path


def tree_digest(root):
    digest = hashlib.sha256()
    for p in sorted(root.rglob("*")):
        if p.is_symlink():
            raise ValueError("source_symlink")
        if not p.is_file() or p.name.startswith("._") or "__pycache__" in p.parts:
            continue
        digest.update(str(p.relative_to(root)).encode() + b"\0")
        digest.update(hashlib.sha256(p.read_bytes()).digest())
    return digest.hexdigest()


def task_preflight(task):
    environment = task / "environment"
    dockerfile = (environment / "Dockerfile").read_text()
    for line in dockerfile.splitlines():
        if not line.startswith("COPY "):
            continue
        sources = shlex.split(line)[1:-1]
        for source in sources:
            if source.startswith("--") or not (environment / source).exists():
                return "missing_or_unsupported_docker_copy:" + source
            if source == "task_metadata.json":
                metadata = json.loads((environment / source).read_text())
                if "verifier_expectations" in metadata:
                    return "verifier_expectations_copied_into_agent_environment"
    return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--source-commit", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--worker", type=Path, required=True)
    parser.add_argument("--claude", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--repeats", type=int, default=1, choices=range(1, 6))
    args = parser.parse_args()
    if args.output.exists():
        raise ValueError("plan_already_exists; use a new output directory")
    if not re.fullmatch(r"[a-f0-9]{40}", args.source_commit):
        raise ValueError("source_commit_must_be_full_sha")
    tasks = []
    exclusions = []
    all_tasks = sorted((args.source.resolve() / "tasks").iterdir())
    for level in ("L1", "L3", "L4"):
        for fmt in ("excel", "word", "ppt", "pdf"):
            for task in all_tasks:
                if not task.is_dir():
                    continue
                config = tomllib.loads((task / "task.toml").read_text())
                meta = config["metadata"]
                if meta["difficulty_level"].startswith(level) and meta["doc_type"] == fmt:
                    reason = task_preflight(task)
                    if reason:
                        exclusions.append({"key": task.name, "reason": reason})
                        continue
                    tasks.append({"key": task.name, "level": level, "format": fmt,
                                  "path": str(task), "digest": tree_digest(task),
                                  "verifierDigest": tree_digest(task / "tests")})
                    break
            else:
                raise ValueError(f"missing_stratum:{level}:{fmt}")
    base_images = set()
    for task in tasks:
        dockerfile = Path(task["path"], "environment/Dockerfile").read_text()
        base_images.update(re.findall(r"(?m)^FROM\s+(\S+)", dockerfile))
    images = {}
    for tag in sorted(base_images):
        image = json.loads(subprocess.check_output(["docker", "image", "inspect", tag]))[0]
        if image["Architecture"] != "amd64" or image["Os"] != "linux":
            raise ValueError("unsupported_image_platform:" + tag)
        images[tag] = {"id": image["Id"], "architecture": image["Architecture"]}
    args.output.mkdir(parents=True, mode=0o700)
    plan = {"schema": "keeco.docops-pilot/v1", "resultClass": "extension",
            "runtimeScope": "keeco.skill-bench-shell/v1", "fullSessionAgent": False,
            "source": "https://github.com/icip-cas/DocOps",
            "sourceCommit": args.source_commit,
            "selection": "Lexicographically first preflight-valid task per L1/L3/L4 x excel/word/ppt/pdf stratum; require complete COPY inputs and no copied verifier_expectations",
            "tasks": tasks, "preflightExclusions": exclusions, "repeats": args.repeats, "model": args.model,
            "modelWeightRevision": "unknown", "arms": ["no-skill", "with-skill"],
            "maxCallsPerTrial": 24, "modelCallTimeoutSeconds": 180,
            "estimatedCostLimitPerTrialUSD": 3,
            "baseImages": images,
            "workerSha256": hashlib.sha256(args.worker.read_bytes()).hexdigest(),
            "claudeVersion": subprocess.check_output([args.claude, "--version"], text=True).strip(),
            "claudeSha256": hashlib.sha256(Path(args.claude).read_bytes()).hexdigest(),
            "limitations": ["Diagnostic public subset, not an official score or contamination-free holdout.",
                            "Evaluates the existing KeeCo Skill terminal policy, not full Session/Office orchestration.",
                            "Claude CLI supplies model text only; it is not a Claude Code agent baseline.",
                            "Skill effect compares upstream asset bundle access with no skill; not a framework superiority claim.",
                            "Costs are CLI estimates; provider billing and server weight revision are unknown.",
                            "No positive oracle solutions are shipped in this DocOps release; only negative calibration is possible."]}
    (args.output / "plan.json").write_text(json.dumps(plan, indent=2) + "\n")
    config = {"job_name": "pilot", "jobs_dir": str(args.output.resolve() / "jobs"),
              "n_attempts": args.repeats, "n_concurrent_trials": 2,
              "retry": {"max_retries": 0}, "environment": {"type": "docker", "delete": True},
              "tasks": [{"path": task["path"]} for task in tasks],
              "artifacts": [{"source": "/root/submission", "destination": "submission"}],
              "agents": [{"import_path": "keeco_agent:KeeCoSkillShell", "model_name": args.model,
                          "kwargs": {"worker": str(args.worker.resolve()), "claude": args.claude,
                                     "mode": mode, "max_calls": 24,
                                     "call_timeout": 180, "trial_cost_limit": 3.0}}
                         for mode in plan["arms"]]}
    (args.output / "job.json").write_text(json.dumps(config, indent=2) + "\n")
    calibration = {**config, "job_name": "negative-calibration", "n_attempts": 1,
                   "agents": [{"name": "nop"}]}
    (args.output / "calibration.json").write_text(json.dumps(calibration, indent=2) + "\n")
    print(json.dumps({"tasks": len(tasks), "trials": len(tasks) * 2 * args.repeats,
                      "plan": str(args.output / "plan.json")}))


if __name__ == "__main__":
    main()
