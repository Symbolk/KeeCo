# -*- coding: utf-8 -*-
"""F-12 工艺卡片 / 参数表 / CNC 参数导出（纯标准库）。

输出三件套：process_card.html（内嵌热力图 SVG）、params.csv、cnc_params.txt。
"""
from __future__ import annotations

import csv
import json
from pathlib import Path


def export_plan(out_dir: Path, part_id: str, plan: dict, route: list[dict],
                features: dict, heatmap_svg: str, explain: dict,
                plan_index: int = 0, program_text: str | None = None,
                program_report: dict | None = None) -> dict:
    """导出单条方案，返回写出的文件路径。"""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    pid = plan.get("plan_id", f"P-{plan_index}")
    html_path = out_dir / f"process_card_{pid}.html"
    csv_path = out_dir / f"params_{pid}.csv"
    cnc_path = out_dir / f"cnc_params_{pid}.txt"

    # HTML 工艺卡片
    rows_route = "".join(
        f"<tr><td>{r['seq']}</td><td>{r['op']}</td><td>{r.get('tool_id', '-')}</td>"
        f"<td>{r.get('allowance_mm', '-')}</td><td>{r.get('strategy', '-')}</td></tr>"
        for r in route)
    zones = plan.get("detail", {}).get("zones", {})
    rows_zone = "".join(
        f"<tr><td>{zone}</td><td>{z['n_rpm']:.0f}</td><td>{z['vf']:.0f}</td>"
        f"<td>{z['ap']}</td><td>{z['ae']}</td>"
        f"<td>{z['pred']['Fc_N']:.0f}</td><td>{z['pred']['Pc_kW']:.2f}</td>"
        f"<td>{z['pred']['Ra_um']:.2f}</td><td>{z['pred']['tool_life_min']:.1f}</td></tr>"
        for zone, z in zones.items())
    risks_html = "".join(f"<li>{r}</li>" for r in explain.get("risks", []))
    basis_rows = "".join(
        f"<tr><td>{b['param']}</td><td>{b['value']}</td><td>{b['type']}</td>"
        f"<td>{b['confidence']}</td><td>{b.get('note', '')}</td></tr>"
        for b in explain.get("basis", []))

    html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>工艺卡片 {part_id} / {pid}</title>
<style>
body{{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:24px;color:#222}}
h1{{font-size:20px}} h2{{font-size:16px;margin-top:20px}}
table{{border-collapse:collapse;width:100%;font-size:13px}}
td,th{{border:1px solid #bbb;padding:5px 8px;text-align:left}}
th{{background:#f3f4f6}}
.tag{{display:inline-block;background:#eef2ff;color:#3730a3;padding:2px 6px;border-radius:4px;font-size:12px}}
.risk{{color:#b91c1c}}
</style>
</head>
<body>
<h1>工艺卡片 · {part_id}</h1>
<p><span class="tag">{pid}</span> <span class="tag">{plan.get('detail', {}).get('plan', {}).get('tool', {}).get('tool_id', '-')}</span></p>

<h2>几何特征</h2>
<table>
<tr><th>叶片数</th><th>流道宽(mm)</th><th>扭曲角(°)</th><th>最小壁厚(mm)</th><th>进口直径(mm)</th><th>出口直径(mm)</th></tr>
<tr><td>{features.get('blades', '-')}</td><td>{features.get('channel_min_mm', '-')}</td>
<td>{features.get('twist_deg', '-')}</td><td>{features.get('wall_min_mm', '-')}</td>
<td>{features.get('inlet_d_mm', '-')}</td><td>{features.get('outlet_d_mm', '-')}</td></tr>
</table>

<h2>可加工性热力图</h2>
{heatmap_svg}

<h2>工艺路线</h2>
<table>
<tr><th>序</th><th>工序</th><th>刀具</th><th>余量(mm)</th><th>策略</th></tr>
{rows_route}
</table>

<h2>分区切削参数（粗铣）</h2>
<table>
<tr><th>分区</th><th>n(rpm)</th><th>vf(mm/min)</th><th>ap(mm)</th><th>ae(mm)</th><th>Fc(N)</th><th>Pc(kW)</th><th>Ra(µm)</th><th>刀具寿命(min)</th></tr>
{rows_zone}
</table>

<h2>成本与工时</h2>
<table>
<tr><th>成本(元)</th><th>总工时(min)</th><th>粗加工(min)</th><th>质量分</th><th>最大主轴负载</th></tr>
<tr><td>{plan.get('detail', {}).get('cost_yuan', 0):.2f}</td>
<td>{plan.get('detail', {}).get('time_min', 0):.2f}</td>
<td>{plan.get('detail', {}).get('rough_time_min', 0):.2f}</td>
<td>{plan.get('detail', {}).get('quality', 0):.2f}</td>
<td>{plan.get('detail', {}).get('max_load', 0)*100:.1f}%</td></tr>
</table>

<h2>参数级依据</h2>
<table>
<tr><th>参数</th><th>值</th><th>依据</th><th>置信度</th><th>说明</th></tr>
{basis_rows}
</table>

<h2>加工程序</h2>
{_program_html(program_report)}

<h2>风险提示</h2>
<ul>{risks_html or '<li>无</li>'}</ul>

<p style="font-size:12px;color:#666">生成：08_impeller_process_params / {pid}</p>
</body>
</html>"""
    html_path.write_text(html, encoding="utf-8")

    # CSV 参数表
    with csv_path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["plan_id", "zone", "tool_id", "vc", "n_rpm", "fz", "vf", "ap", "ae",
                    "Fc_N", "Pc_kW", "Ra_um", "tool_life_min", "spindle_load"])
        for zone, z in zones.items():
            w.writerow([pid, zone, plan.get('detail', {}).get('plan', {}).get('tool', {}).get('tool_id', '-'),
                        plan.get('detail', {}).get('plan', {}).get('vc'),
                        f"{z['n_rpm']:.0f}", z['fz'], f"{z['vf']:.0f}",
                        z['ap'], z['ae'],
                        f"{z['pred']['Fc_N']:.0f}", f"{z['pred']['Pc_kW']:.3f}",
                        f"{z['pred']['Ra_um']:.2f}", f"{z['pred']['tool_life_min']:.1f}",
                        f"{z['spindle_load']:.3f}"])

    # CNC 参数文件
    lines = [
        f"# CNC 参数 · {part_id} · {pid}",
        f"# 刀具: {plan.get('detail', {}).get('plan', {}).get('tool', {}).get('tool_id', '-')}",
    ]
    for zone, z in zones.items():
        lines.append(f"[{zone}]")
        lines.append(f"n_rpm = {z['n_rpm']:.0f}")
        lines.append(f"vf_mm_min = {z['vf']:.0f}")
        lines.append(f"ap_mm = {z['ap']}")
        lines.append(f"ae_mm = {z['ae']}")
        lines.append(f"fz_mm = {z['fz']}")
        lines.append("")
    cnc_path.write_text("\n".join(lines), encoding="utf-8")

    out = {"html": str(html_path), "csv": str(csv_path), "cnc": str(cnc_path)}
    if program_text:
        nc_path = out_dir / f"program_{pid}.nc"
        nc_path.write_text(program_text, encoding="utf-8")
        out["nc"] = str(nc_path)
    return out


def export_top_plans(out_dir: Path, part_id: str, plans: list[dict],
                     route: list[dict], features: dict, heatmap_svg: str,
                     explains: list[dict], programs: list[dict] | None = None) -> dict:
    """导出 Top-N 方案，返回 {pid: 路径字典}。"""
    out = {}
    programs = programs or []
    for i, (p, ex) in enumerate(zip(plans, explains)):
        pid = p.get("plan_id", f"P-{i+1}")
        prog = programs[i] if i < len(programs) else None
        out[pid] = export_plan(
            out_dir, part_id, p, route, features, heatmap_svg, ex, i,
            None if prog is None else prog.get("text"), prog)
    return out


def _program_html(report: dict | None) -> str:
    if not report:
        return "<p>未生成</p>"
    syn = report.get("syntax") or {}
    col = report.get("collision") or {}
    hits = col.get("hits") or []
    limits = col.get("limits") or []
    return (
        "<table><tr><th>刀具</th><th>语法通过率</th><th>切削段</th><th>碰撞</th><th>超限</th></tr>"
        f"<tr><td>{report.get('tool_id') or '-'} / D{report.get('d_mm')}</td>"
        f"<td>{syn.get('pass_rate')}</td><td>{report.get('cutting_moves')}</td>"
        f"<td>{'无' if not hits else '；'.join(hits)}</td>"
        f"<td>{'无' if not limits else '；'.join(limits)}</td></tr></table>"
        "<p>刀路是工作台分度后的流道中线分层粗铣，刀轴直立。语法和碰撞由重读程序得出。</p>"
    )
