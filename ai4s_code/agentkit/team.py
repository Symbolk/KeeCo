# -*- coding: utf-8 -*-
"""按岗位交接。后一岗只看见上一岗的 handoff 和本岗材料。"""
from __future__ import annotations

import json
import re
from pathlib import Path

from .llm import chat, compact, load_config

_FENCE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.S)


def parse_json_block(text: str) -> dict | None:
    match = _FENCE.search(text)
    raw = match.group(1) if match else ""
    if not raw:
        start = text.find("{")
        end = text.rfind("}")
        raw = text[start:end + 1] if start >= 0 and end > start else ""
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def run_team(track: str, title: str, task: str, case: str, roles: list[dict], out_path: Path) -> dict:
    """一场比赛内部的角色交接。每个角色只看自己的材料和上一岗交来的 handoff。"""
    cfg = load_config()
    transcript = []
    prior = ""
    for index, role in enumerate(roles, start=1):
        last = index == len(roles)
        material = role.get("context")
        if not material:
            material = case
        messages = [
            {
                "role": "system",
                "content": (
                    "用简体中文完成本岗职责，并把结果交给下一岗。"
                    "工具、公式或评分程序给出的数字不能改写，也不能另造测量值。"
                    "大模型不是唯一判断依据。冲突不能只靠票数解决。"
                    "回复先写四五句理由，最后给一个 JSON 对象，字段为 "
                    "stance、points、handoff、decision。"
                ),
            },
            {
                "role": "user",
                "content": (
                    f"比赛：{title}\n"
                    f"本岗：{role['name']}（{index}/{len(roles)}）\n"
                    f"职责：{role['duty']}\n"
                    f"这场要完成的事：{task}\n\n"
                    f"本岗材料：\n{compact(material)}\n\n"
                    f"上一岗交接：\n{prior or '（你是第一岗，没有上一岗）'}\n\n"
                    + ("你是最后一岗。decision 写这场比赛的结论，并写清各岗交接是否接上。"
                       if last else "handoff 只写下一岗必须接着做的事，不要替它做完。")
                ),
            },
        ]
        raw = chat(messages)
        parsed = parse_json_block(raw)
        transcript.append({
            "id": role["id"],
            "name": role["name"],
            "raw": raw,
            "parsed": parsed,
        })
        handed = parsed or {"note": raw[:500]}
        prior = json.dumps(
            {"from": role["name"],
             "stance": handed.get("stance"),
             "points": handed.get("points"),
             "handoff": handed.get("handoff"),
             "decision": handed.get("decision")},
            ensure_ascii=False, indent=2)
        print(f"[agent] {role['name']} 完成")

    report = transcript[-1]["parsed"] or {"decision": transcript[-1]["raw"]}
    result = {
        "track": track,
        "title": title,
        "model": cfg["model_name"],
        "gateway": cfg["url"],
        "task": task,
        "transcript": transcript,
        "report": report,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result
