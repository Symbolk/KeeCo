"""Produce a readable, offline report from two frozen diagnostic runs."""
from __future__ import annotations
import argparse
import html
import json
import os
from pathlib import Path
from urllib.parse import quote


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    before = json.loads(args.baseline.read_text())
    after = json.loads(args.candidate.read_text())
    checks = {}
    for field in ("sourceCommit", "tasks", "model", "baseImages", "claudeSha256",
                  "maxCallsPerTrial", "estimatedCostLimitPerTrialUSD", "repeats", "arms"):
        checks[field] = before["plan"][field] == after["plan"][field]
    checks["modelCallTimeoutSeconds"] = (before["plan"].get("modelCallTimeoutSeconds")
                                         == after["plan"].get("modelCallTimeoutSeconds"))
    if not all(checks.values()):
        raise ValueError("comparison_conditions_differ:" + str(checks))
    if any(not s["complete"] for r in (before, after) for s in r["summary"]):
        raise ValueError("comparison_incomplete; wait for every planned trial")
    task_count = len(before["plan"]["tasks"])
    repeats = before["plan"]["repeats"]
    trial_count = task_count * repeats * len(before["plan"]["arms"]) * 2

    result = {"schema": "keeco.docops-development-comparison/v1",
              "conditionsMatch": checks, "model": before["plan"]["model"],
              "sourceCommit": before["plan"]["sourceCommit"],
              "modelDeadlineEvidence": (
                  "Explicit plan field" if "modelCallTimeoutSeconds" in before["plan"]
                  else "Legacy plans omit this field; inspect frozen adapter source for the 180-second default."),
              "baseline": before, "candidate": after,
              "interpretation": [
                  f"Same {task_count} public tasks, two skill arms, {repeats} attempt(s) per condition; {trial_count} model trials.",
                  "Only the candidate policy gives malformed actions feedback within the original call budget.",
                  "Native artifact reward and execution status are separate: an artifact may pass after a timeout or exhausted budget.",
                  "Development rerun after observing baseline failures, not a fresh holdout or a significant framework comparison.",
                  "Full Session/Office orchestration is not exercised. CLI is the tool-free model transport.",
                  "Jobs shared the same server and partly overlapped; latency is descriptive, not a controlled speed comparison.",
                  "Upstream skill dependencies and container networking can affect scores; observed module/proxy errors are listed separately.",
                  "All prices are CLI estimates; interrupted-call usage and actual provider billing can be unknown."]}
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "comparison.json").write_text(json.dumps(result, indent=2) + "\n")
    esc = html.escape
    table = []
    for arm, arm_label in (("no-skill", "无文档技能"), ("with-skill", "上游文档技能")):
        for level in ("L1", "L3", "L4", "all"):
            groups = [next(s for s in r["summary"] if s["arm"] == arm and s["level"] == level)
                      for r in (before, after)]
            table.append("<tr><td>" + arm_label + "</td><td>" + ("合计" if level == "all" else level)
                         + "</td>" + "".join(f'<td>{s["passed"]} / {s["expected"]}</td>' for s in groups)
                         + "</tr>")
    detail = []
    for task in before["plan"]["tasks"]:
        for arm in before["plan"]["arms"]:
            cells = []
            for r, report_path in ((before, args.baseline), (after, args.candidate)):
                trials = [t for t in r["trials"] if t["task"] == task["key"] and t["arm"] == arm]
                trial_cells = []
                for t in trials:
                    text = esc(f'reward={t["nativeReward"]}; {t["status"]}; calls={t["modelCalls"]}')
                    if t["error"]:
                        text += "<br><small>" + esc(str(t["error"])) + "</small>"
                    diagnostics = t.get("executionDiagnostics", {})
                    if diagnostics:
                        text += "<br><small>" + esc(
                            f'格式反馈 {diagnostics["malformedActionFeedbacks"]} 次；命令 {diagnostics["commands"]} 次') + "</small>"
                        if diagnostics["missingModuleObserved"] or diagnostics["proxyFailureObserved"]:
                            text += "<br><small>轨迹中出现依赖缺失或代理连接错误；参见执行轨迹。</small>"
                    for check in t.get("failedCheckDetails", []):
                        detail_text = "\n".join(check["assertions"]) or check["message"] or check["name"]
                        text += "<br><small>" + esc(detail_text) + "</small>"
                    for label, artifact in (("原生校验", "verifier/ctrf.json"),
                                            ("执行轨迹", "agent/keeco-trajectory.jsonl")):
                        path = report_path.parent / "jobs" / "pilot" / t["trial"] / artifact
                        if path.is_file():
                            href = quote(os.path.relpath(path, args.output), safe="/")
                            text += f'<br><a href="{esc(href)}">{label}</a>'
                    trial_cells.append(text)
                cells.append("<td>" + "<br>".join(trial_cells) + "</td>")
            detail.append("<tr><td>" + esc(task["level"] + " / " + task["format"] + " / " + arm)
                          + "<br><small>" + esc(task["key"]) + "</small></td>" + "".join(cells) + "</tr>")
    costs = []
    completion = []
    for label, run in (("原版", before), ("修复版", after)):
        groups = [s for s in run["summary"] if s["level"] == "all"]
        completion.append(f'{label}：文件通过且正常结束 {sum(s["passedAndFinished"] for s in groups)} / '
                          f'{sum(s["expected"] for s in groups)}；文件通过但执行异常 '
                          f'{sum(s["passedWithExecutionFailure"] for s in groups)} 次。')
        costs.append(f'{label}已记录费用估算 ${sum(s["estimatedCostUSD"] for s in groups):.4f}；'
                     f'{sum(s["unknownCostTrials"] for s in groups)} 次运行存在未确认或部分费用。')
    environment_affected = sum(
        t.get("executionDiagnostics", {}).get("missingModuleObserved", False)
        or t.get("executionDiagnostics", {}).get("proxyFailureObserved", False)
        for t in after["trials"])
    document = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>KeeCo DocOps 开发评测</title><style>
body{font:16px/1.6 system-ui,sans-serif;max-width:1100px;margin:40px auto;padding:0 20px;color:#18252f;background:#fafbf9}
h1,h2{line-height:1.3}table{border-collapse:collapse;width:100%;background:white;margin:20px 0}th,td{border:1px solid #d5ded8;text-align:left;padding:10px;vertical-align:top}th{background:#eaf1eb}small{font-size:12px;overflow-wrap:anywhere}p{max-width:85ch}code{overflow-wrap:anywhere}.scroll{overflow:auto}
</style><h1>KeeCo · DocOps 开发评测</h1>
<p>TASKCOUNT 道公开题 × 2 个技能配置 × 2 个策略版本，每条件每题 REPEATS 次，共 TRIALCOUNT 次模型运行。覆盖 L1、L3、L4 与 Excel、Word、PPT、PDF；L4 仅覆盖 L4COUNT 道题。</p>
<p>模型：<code>MODEL</code>。执行对象为 KeeCo 现有 <code>skill-bench-shell</code>，Claude CLI 仅提供模型文本。完整 Session / Office 编排未覆盖。</p>
<h2>原生文件校验通过数</h2><p>每题依据上游原始 verifier 的 reward。正常结束、调用超时、预算耗尽及基础设施错误另列，不能把“文件正确”理解为“运行流程正常结束”。</p>
<div class="scroll"><table><thead><tr><th>技能配置</th><th>难度</th><th>原版</th><th>格式纠正修复版</th></tr></thead><tbody>SUMMARY</tbody></table></div>
<p>COMPLETION</p>
<h2>范围与限制</h2><p>修复只增加预算内格式反馈：不合法的 JSON 不执行命令，纠正调用仍消耗同一份 24 次上限。每次模型调用限时 180 秒，任务总时限遵循上游配置。</p>
<p>这是观察原版失败后进行的开发复测，不构成独立保留集评估，也不能据此声称完整 KeeCo 优于 ReAct。任务选择、排除项、版本、原始轨迹和每次结果在 JSON 中保留。两个批次曾部分重叠使用同一服务器，耗时只作描述。</p>
<p>修复版 ENVCOUNT 次运行的命令输出出现依赖缺失或代理连接错误（可能后来恢复，不能据此直接判定最终失败原因）。分数描述本轮冻结环境下的结果，不能把这些问题全部归于模型或技能质量。</p>
<p>COSTS</p><p>上游提交：<code>COMMIT</code>。<a href="https://github.com/icip-cas/DocOps">DocOps 官方源码</a> · <a href="comparison.json">完整比较 JSON</a></p>
<h2>逐题证据</h2><div class="scroll"><table><thead><tr><th>任务 / 配置</th><th>原版</th><th>修复版</th></tr></thead><tbody>DETAIL</tbody></table></div></html>'''
    for key, value in {"TASKCOUNT": str(task_count), "REPEATS": str(repeats),
                       "TRIALCOUNT": str(trial_count),
                       "L4COUNT": str(sum(t["level"] == "L4" for t in before["plan"]["tasks"])),
                       "MODEL": esc(result["model"]), "SUMMARY": "".join(table),
                       "COMPLETION": "<br>".join(map(esc, completion)),
                       "ENVCOUNT": str(environment_affected),
                       "DETAIL": "".join(detail), "COSTS": "<br>".join(map(esc, costs)),
                       "COMMIT": esc(result["sourceCommit"])}.items():
        document = document.replace(key, value)
    (args.output / "report.html").write_text(document)
    print(args.output / "report.html")


if __name__ == "__main__":
    main()
