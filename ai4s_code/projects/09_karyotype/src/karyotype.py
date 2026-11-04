# -*- coding: utf-8 -*-
"""F-06 核型分组与配对。

按长度降序分 N 组（N ≈ count/2），组内按长度相似度贪心配对。
配对仅作辅助展示，不作为最终诊断依据。
"""
from __future__ import annotations

from .segment import Instance


def group_and_pair(instances: list[Instance], expected_groups: int = 20) -> list[dict]:
    """返回每条染色体的 group 与 pair_id。"""
    if not instances:
        return []
    sorted_ins = sorted(instances, key=lambda i: -i.length)
    n = len(sorted_ins)
    n_groups = max(1, min(expected_groups, n))
    per_group = n // n_groups
    remainder = n % n_groups

    assignments = {}
    idx = 0
    for g in range(n_groups):
        size = per_group + (1 if g < remainder else 0)
        group_label = _group_label(g, n_groups)
        group_members = sorted_ins[idx:idx + size]
        idx += size
        # 组内配对：按长度相邻两两配对
        group_members.sort(key=lambda i: i.length)
        pair_counter = 0
        for i in range(0, len(group_members), 2):
            pair_counter += 1
            pid = f"{group_label}-{pair_counter:02d}"
            for j in range(i, min(i + 2, len(group_members))):
                assignments[group_members[j].instance_id] = {
                    "group": group_label, "pair_id": pid}
    result = []
    for inst in instances:
        a = assignments.get(inst.instance_id, {"group": "?", "pair_id": "?"})
        result.append({"instance_id": inst.instance_id,
                       "group": a["group"], "pair_id": a["pair_id"]})
    return result


def _group_label(g: int, n_groups: int) -> str:
    """组号 → 标签。前 n_groups-2 为 1..N-2，最后两个为 X/Y。"""
    if g < n_groups - 2:
        return str(g + 1)
    if g == n_groups - 2:
        return "X"
    return "Y"
