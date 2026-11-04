# -*- coding: utf-8 -*-
"""F-12 三视图导出：甘特图 / 设备负荷热力 / 重排差异图。

纯标准库实现，直接生成内嵌 SVG 的 HTML 文件（零依赖、离线可开）。
"""
from __future__ import annotations

import html
from typing import Any, Optional

from .models import Dataset, min_to_iso

# 订单着色板（确定性取色）
_PALETTE = ["#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f",
            "#edc949", "#af7aa1", "#ff9da7", "#9c755f", "#bab0ac",
            "#6b5b95", "#88b04b"]


def _esc(s: Any) -> str:
    return html.escape(str(s))


# ----------------------------------------------------------------- 甘特图
def render_gantt(dataset: Dataset, plan: dict[str, dict], title: str = "排产甘特图") -> str:
    parent_of = {oid: (o.parent_id or oid) for oid, o in dataset.orders.items()}
    order_ids = sorted(set(parent_of.values()))
    color = {oid: _PALETTE[i % len(_PALETTE)] for i, oid in enumerate(order_ids)}
    op_order = {op.op_id: parent_of.get(op.order_id, op.order_id)
                for op in dataset.all_operations()}

    makespan = max((p["end"] for p in plan.values()), default=1440)
    width, row_h, left = 1180, 34, 110
    top = 46
    span = max(makespan, 1)
    scale = (width - left - 30) / span
    machines = sorted(dataset.machines)
    height = top + row_h * len(machines) + 60

    def x(t: int) -> float:
        return left + t * scale

    parts: list[str] = []
    parts.append(f'<svg width="{width}" height="{height}" xmlns="http://www.w3.org/2000/svg"'
                 f' font-family="Consolas,monospace" font-size="11">')
    parts.append(f'<text x="{left}" y="24" font-size="15" font-weight="bold">{_esc(title)}</text>')

    # 班次背景 + 时间刻度（每 4 小时）
    day = 1440
    d = 0
    while d * day < makespan:
        for ws, we in ((480, 720), (780, 1020)):
            s, e = d * day + ws, d * day + we
            if s >= makespan:
                continue
            parts.append(f'<rect x="{x(s):.1f}" y="{top}" width="{(min(e, makespan) - s) * scale:.1f}"'
                         f' height="{row_h * len(machines)}" fill="#f4f7fb"/>')
        parts.append(f'<text x="{x(d * day):.1f}" y="{top - 6}" fill="#888">'
                     f'{_esc(min_to_iso(d * day, dataset.horizon_start)[:10])}</text>')
        d += 1
    t = 0
    while t <= makespan:
        parts.append(f'<line x1="{x(t):.1f}" y1="{top}" x2="{x(t):.1f}"'
                     f' y2="{top + row_h * len(machines)}" stroke="#ddd"/>')
        parts.append(f'<text x="{x(t):.1f}" y="{top + row_h * len(machines) + 14}"'
                     f' fill="#999" font-size="9">{_esc(min_to_iso(t, dataset.horizon_start)[5:16])}</text>')
        t += 240

    # 维护窗（红色底纹）
    for r, mid in enumerate(machines):
        y0 = top + r * row_h
        m = dataset.machines[mid]
        for ms, me in list(m.maintenance_windows):
            parts.append(f'<rect x="{x(ms):.1f}" y="{y0}" width="{(me - ms) * scale:.1f}"'
                         f' height="{row_h - 6}" fill="#e15759" opacity="0.35"/>')
        for ms, me in getattr(m, "extra_windows", ()) or ():
            parts.append(f'<rect x="{x(ms):.1f}" y="{y0}" width="{(me - ms) * scale:.1f}"'
                         f' height="{row_h - 6}" fill="#59a14f" opacity="0.20"/>')

    # 任务块
    for r, mid in enumerate(machines):
        y0 = top + r * row_h
        parts.append(f'<text x="8" y="{y0 + 20}" font-weight="bold">{_esc(mid)}</text>')
        items = sorted((p for p in plan.items() if p[1]["machine_id"] == mid),
                       key=lambda kv: kv[1]["start"])
        for op_id, p in items:
            oid = op_order.get(op_id, "?")
            wpx = max((p["end"] - p["start"]) * scale, 2.0)
            parts.append(
                f'<rect x="{x(p["start"]):.1f}" y="{y0 + 3}" width="{wpx:.1f}" height="{row_h - 12}"'
                f' fill="{color.get(oid, "#666")}" stroke="#333" stroke-width="0.4">'
                f'<title>{_esc(op_id)} | {_esc(oid)} | '
                f'{_esc(min_to_iso(p["start"], dataset.horizon_start))} → '
                f'{_esc(min_to_iso(p["end"], dataset.horizon_start))}</title></rect>')
            if wpx > 56:
                parts.append(f'<text x="{x(p["start"]) + 3:.1f}" y="{y0 + 17}" fill="#fff"'
                             f' font-size="9">{_esc(op_id)}</text>')
    parts.append("</svg>")

    # 图例（订单数过多时只给抽样说明，避免页面被图例撑爆）
    if len(order_ids) <= 24:
        legend = " ".join(
            f'<span style="display:inline-block;width:12px;height:12px;background:{color[oid]};'
            f'margin-right:4px"></span>{_esc(oid)}' for oid in order_ids)
    else:
        legend = (f"共 {len(order_ids)} 个官方订单（每单按 parent_id 同色），"
                  f"色块悬停可见流转批与工单号；图中省略逐单图例。")
    return _page(title, "".join(parts), legend)


# ----------------------------------------------------------------- 负荷热力图
def render_load(dataset: Dataset, calendars, plan: dict[str, dict],
                title: str = "设备负荷热力图") -> str:
    days = max((p["end"] for p in plan.values()), default=0) // 1440 + 1
    machines = sorted(dataset.machines)
    cell_w, cell_h, left, top = 130, 30, 110, 46
    width = left + cell_w * days + 30
    height = top + cell_h * len(machines) + 40
    busy: dict[tuple[str, int], int] = {}
    for p in plan.values():
        for d in range(p["start"] // 1440, (p["end"] - 1) // 1440 + 1):
            a = max(p["start"], d * 1440)
            b = min(p["end"], (d + 1) * 1440)
            # 跨班工序墙钟含夜间停表，按班内有效分钟计占用
            busy[(p["machine_id"], d)] = busy.get((p["machine_id"], d), 0) + \
                calendars[p["machine_id"]].busy_minutes_between(a, b)

    parts = [f'<svg width="{width}" height="{height}" xmlns="http://www.w3.org/2000/svg"'
             f' font-family="Consolas,monospace" font-size="11">',
             f'<text x="{left}" y="24" font-size="15" font-weight="bold">{_esc(title)}</text>']
    for d in range(days):
        parts.append(f'<text x="{left + d * cell_w + 6}" y="{top - 8}">'
                     f'{_esc(min_to_iso(d * 1440, dataset.horizon_start)[:10])}</text>')
    for r, mid in enumerate(machines):
        y0 = top + r * cell_h
        parts.append(f'<text x="8" y="{y0 + 19}" font-weight="bold">{_esc(mid)}</text>')
        for d in range(days):
            avail = calendars[mid].busy_minutes_between(d * 1440, (d + 1) * 1440)
            ratio = busy.get((mid, d), 0) / avail if avail else 0.0
            g = int(255 - min(max(ratio, 0.0), 1.0) * 200)
            fill = f"rgb(255,{g},{g})"
            parts.append(f'<rect x="{left + d * cell_w}" y="{y0}" width="{cell_w - 4}"'
                         f' height="{cell_h - 4}" fill="{fill}" stroke="#ccc"/>'
                         f'<text x="{left + d * cell_w + 8}" y="{y0 + 19}">{ratio:.0%}</text>')
    parts.append("</svg>")
    return _page(title, "".join(parts), "颜色越红负荷越高；分母为当日设备可用分钟（日历−维护+加班）。")


# ----------------------------------------------------------------- 差异图
def render_diff(dataset: Dataset, before: dict[str, dict], after: dict[str, dict],
                title: str = "重排差异图") -> str:
    op_order = {op.op_id: op.order_id for op in dataset.all_operations()}
    all_ops = sorted(set(before) | set(after))
    added = [o for o in all_ops if o not in before]
    removed = [o for o in all_ops if o not in after]
    moved = [o for o in all_ops if o in before and o in after
             and (before[o]["machine_id"] != after[o]["machine_id"]
                  or before[o]["start"] != after[o]["start"])]
    kept_n = len(all_ops) - len(added) - len(removed) - len(moved)

    width, left = 1180, 120
    span = max([p["end"] for p in list(before.values()) + list(after.values())] or [1440])
    scale = (width - left - 40) / span
    row_h = 20
    rows = added + moved + removed
    height = 60 + row_h * max(len(rows), 1) + 40

    def x(t: int) -> float:
        return left + t * scale

    parts = [f'<svg width="{width}" height="{height}" xmlns="http://www.w3.org/2000/svg"'
             f' font-family="Consolas,monospace" font-size="11">',
             f'<text x="{left}" y="24" font-size="15" font-weight="bold">{_esc(title)}</text>',
             f'<text x="{left}" y="42" fill="#555">新增 {len(added)}（绿） / '
             f'移动 {len(moved)}（黄） / 删除 {len(removed)}（红） / 未变 {kept_n}</text>']
    y = 60
    for op_id in rows:
        parts.append(f'<text x="8" y="{y + 13}">{_esc(op_id)}</text>')
        if op_id in before:
            p = before[op_id]
            color = "#e15759" if op_id in removed else "#edc949"
            parts.append(f'<rect x="{x(p["start"]):.1f}" y="{y}" '
                         f'width="{max((p["end"] - p["start"]) * scale, 2):.1f}" height="7"'
                         f' fill="{color}" opacity="0.85"><title>原: {_esc(p["machine_id"])} '
                         f'{_esc(min_to_iso(p["start"], dataset.horizon_start))}</title></rect>')
        if op_id in after:
            p = after[op_id]
            color = "#59a14f" if op_id in added else "#f28e2b"
            parts.append(f'<rect x="{x(p["start"]):.1f}" y="{y + 9}" '
                         f'width="{max((p["end"] - p["start"]) * scale, 2):.1f}" height="7"'
                         f' fill="{color}" opacity="0.9"><title>新: {_esc(p["machine_id"])} '
                         f'{_esc(min_to_iso(p["start"], dataset.horizon_start))}</title></rect>')
        y += row_h
    if not rows:
        parts.append(f'<text x="{left}" y="{y + 20}" fill="#666">本事件未引起任何任务变化。</text>')
    parts.append("</svg>")
    return _page(title, "".join(parts), "上行=原计划位置，下行=新计划位置。")


# ----------------------------------------------------------------- 页面骨架
def _page(title: str, svg: str, footnote: str) -> str:
    return ("<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
            f"<title>{_esc(title)}</title>"
            "<style>body{font-family:Consolas,'Microsoft YaHei',monospace;margin:24px;background:#fff}"
            ".foot{color:#777;font-size:12px;margin-top:12px}</style></head><body>"
            f"{svg}<div class=\"foot\">{_esc(footnote)}</div></body></html>")


def export_views(dataset: Dataset, calendars, plan: dict[str, dict],
                 out_dir: str, stem: str,
                 before: Optional[dict[str, dict]] = None,
                 after_dataset: Optional[Dataset] = None,
                 after_calendars=None,
                 after_plan: Optional[dict[str, dict]] = None) -> dict[str, str]:
    """导出甘特/负荷（+可选差异）三视图，返回 {视图名: 文件路径}。"""
    import os
    os.makedirs(out_dir, exist_ok=True)
    paths: dict[str, str] = {}

    p = os.path.join(out_dir, f"{stem}_gantt.html")
    with open(p, "w", encoding="utf-8") as f:
        f.write(render_gantt(dataset, plan, f"{stem} · 甘特图"))
    paths["gantt"] = p

    p = os.path.join(out_dir, f"{stem}_load.html")
    with open(p, "w", encoding="utf-8") as f:
        f.write(render_load(dataset, calendars, plan, f"{stem} · 负荷热力"))
    paths["load"] = p

    if before is not None and after_plan is not None:
        ds2 = after_dataset or dataset
        p = os.path.join(out_dir, f"{stem}_diff.html")
        with open(p, "w", encoding="utf-8") as f:
            f.write(render_diff(ds2, before, after_plan, f"{stem} · 重排差异"))
        paths["diff"] = p
    return paths
