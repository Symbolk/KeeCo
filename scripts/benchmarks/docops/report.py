"""Recompute pilot results from Harbor's per-trial evidence, without an LLM judge."""
from __future__ import annotations
import argparse
import collections
import json
import re
from datetime import datetime
from pathlib import Path


def duration(start, finish):
    return (datetime.fromisoformat(finish) - datetime.fromisoformat(start)).total_seconds() if start and finish else None


def execution_diagnostics(path):
    trajectory = path / "agent" / "keeco-trajectory.jsonl"
    events = [json.loads(line) for line in trajectory.read_text().splitlines()] if trajectory.exists() else []
    records = [event.get("record", {}) for event in events]
    commands = [r for r in records if "action" in r]
    output = "\n".join(str(r.get("output", {})) for r in commands)
    return {
        "malformedActionFeedbacks": sum("feedback" in r for r in records),
        "commands": sum(event["kind"] == "execute" for event in events),
        "nonZeroCommands": sum(r.get("output", {}).get("return_code", 0) != 0 for r in commands),
        "missingModuleObserved": "ModuleNotFoundError:" in output,
        "proxyFailureObserved": "ProxyError(" in output,
        "missingCommandObserved": "command not found" in output,
    }


def trial_rows(job):
    rows = []
    for path in sorted(job.glob("*/result.json")):
        data = json.loads(path.read_text())
        if "task_name" not in data:
            continue
        agent = data.get("agent_result") or {}
        metadata = agent.get("metadata") or {}
        reward = (data.get("verifier_result") or {}).get("rewards", {}).get("reward")
        error = data.get("exception_info") or {}
        test_path = path.parent / "verifier" / "ctrf.json"
        tests = json.loads(test_path.read_text()).get("results", {}).get("tests", []) if test_path.exists() else []
        execution = data.get("agent_execution") or {}
        transport_failed = "transportError" in metadata
        error_log = path.parent / "agent" / "adapter-errors.log"
        call_timed_out = transport_failed and error_log.exists() and bool(
            re.search(r"(?:^|\n)TimeoutError(?::[^\n]*)?\s*\Z", error_log.read_text()))
        # The per-call deadline is a declared execution budget. Preserve its
        # native artifact verdict while separating it from transport failures
        # such as an unavailable binary. Unknown billed usage stays explicit.
        status = error.get("exception_type") or (
            "model_timeout" if call_timed_out else "transport_error"
            if transport_failed else metadata.get("executionStatus", "finished"))
        message = error.get("exception_message") or (
            (metadata.get("transportError") or "model_transport_interrupted")
            if transport_failed else metadata.get("error"))
        task_path = data["config"]["task"].get("path")
        if not task_path:
            raise ValueError("local_task_identity_missing")
        rows.append({"task": Path(task_path).name, "nativeTaskName": data["task_name"], "trial": data["trial_name"],
                     "arm": metadata.get("skillMode", data["config"]["agent"].get("kwargs", {}).get("mode")),
                     "status": status,
                     "error": message,
                     "nativeReward": reward, "estimatedCostUSD": agent.get("cost_usd"),
                     "partialCost": transport_failed,
                     "inputTokens": agent.get("n_input_tokens"), "outputTokens": agent.get("n_output_tokens"),
                     "modelCalls": metadata.get("modelCalls"),
                     "startedAt": data.get("started_at"), "finishedAt": data.get("finished_at"),
                     "latencySeconds": duration(data.get("started_at"), data.get("finished_at")),
                     "agentSeconds": duration(execution.get("started_at"), execution.get("finished_at")),
                     "failedChecks": [t["name"] for t in tests if t.get("status") == "failed"],
                     "failedCheckDetails": [
                         {"name": t["name"], "message": t.get("message"),
                          "assertions": [line.strip() for line in t.get("trace", "").splitlines()
                                         if re.match(r"^E\s+", line)]}
                         for t in tests if t.get("status") == "failed"],
                     "executionDiagnostics": execution_diagnostics(path.parent),
                     "testCount": len(tests), "evidence": str(path)})
    return rows


def aggregate(plan, rows):
    expected_keys = {t["key"] for t in plan["tasks"]}
    seen = collections.Counter()
    summaries = []
    for row in rows:
        if row["task"] not in expected_keys or row["arm"] not in plan["arms"]:
            raise ValueError("unexpected_trial")
        seen[row["task"], row["arm"]] += 1
        if seen[row["task"], row["arm"]] > plan["repeats"]:
            raise ValueError("duplicate_or_unplanned_retry")
    for arm in plan["arms"]:
        for level in ("all", "L1", "L3", "L4"):
            selected = {t["key"] for t in plan["tasks"] if level == "all" or t["level"] == level}
            group = [r for r in rows if r["arm"] == arm and r["task"] in selected]
            expected = len(selected) * plan["repeats"]
            scored = [r for r in group if r["nativeReward"] is not None]
            invalid = [r for r in group if r["status"] not in (
                "finished", "agent_error", "model_timeout", "AgentTimeoutError", "NonZeroAgentExitCodeError")]
            complete = len(scored) == expected and not invalid
            summaries.append({"arm": arm, "level": level, "expected": expected,
                              "recorded": len(group), "scored": len(scored),
                              "passed": sum(r["nativeReward"] == 1 for r in scored),
                              "passedAndFinished": sum(r["nativeReward"] == 1 and r["status"] == "finished" for r in scored),
                              "passedWithExecutionFailure": sum(r["nativeReward"] == 1 and r["status"] != "finished" for r in scored),
                              "notRunOrMissing": expected - len(group),
                              "missingVerdict": len(group) - len(scored),
                              "infrastructureOrTransportErrors": len(invalid),
                              "complete": complete,
                              "nativeScore": sum(r["nativeReward"] for r in scored) / expected if complete and expected else None,
                              "estimatedCostUSD": sum(r["estimatedCostUSD"] or 0 for r in group),
                              "unknownCostTrials": sum(r["estimatedCostUSD"] is None or r.get("partialCost", False) for r in group),
                              "statuses": dict(collections.Counter(r["status"] for r in group))})
    return summaries


def verify_negative_calibration(plan, rows):
    if collections.Counter(r["task"] for r in rows) != collections.Counter(t["key"] for t in plan["tasks"]):
        raise ValueError("calibration_incomplete")
    for row in rows:
        if row["nativeReward"] != 0 or row["status"] != "finished" or not row["testCount"]:
            raise ValueError("calibration_failed:" + row["task"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--check-calibration", action="store_true")
    args = parser.parse_args()
    plan = json.loads((args.directory / "plan.json").read_text())
    if args.check_calibration:
        rows = trial_rows(args.directory / "jobs" / "negative-calibration")
        verify_negative_calibration(plan, rows)
        print(json.dumps({"negativeCalibration": "passed", "tasks": len(rows)}))
        return
    rows = trial_rows(args.directory / "jobs" / "pilot")
    result = {"plan": plan, "summary": aggregate(plan, rows), "trials": rows}
    (args.directory / "report.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result["summary"], indent=2))


if __name__ == "__main__":
    main()
