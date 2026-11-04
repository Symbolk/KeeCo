"""F-11 Web 控制台 / 报告：任务、进度、证据、回放四视图（单文件 HTML，无 CDN）。

产物 `out/<task_id>.html` 自带数据、离线可开；证据帧被复制到
`out/evidence/<task_id>/`，用相对路径引用，拷走整个 out 目录即可复现。
"""

from __future__ import annotations

import html
import json
import shutil
from pathlib import Path

from . import audit, config

MAX_EVIDENCE = 8


def prepare_evidence(result: dict) -> dict:
    """把证据帧复制到 out/evidence/<task_id>/，返回 帧路径 → 相对路径 映射。"""
    task_id = result["task_id"]
    dst = config.OUT_DIR / "evidence" / task_id
    mapping = {}
    for ev in result.get("events") or []:
        for f in (ev.get("frames") or [])[:3]:
            if f and Path(f).exists() and f not in mapping:
                if len(mapping) >= MAX_EVIDENCE:
                    break
                dst.mkdir(parents=True, exist_ok=True)
                name = Path(f).name
                target = dst / name
                if not target.exists():
                    shutil.copy2(f, target)
                mapping[f] = f"evidence/{task_id}/{name}"
    return mapping


def render(result: dict, mapping: dict | None = None,
           records: list | None = None) -> str:
    mapping = mapping or {}
    data = json.loads(json.dumps(result, ensure_ascii=False))
    for ev in data.get("events") or []:
        ev["frames"] = [{"path": mapping.get(f, ""), "name": Path(f).name}
                        for f in ev.get("frames") or []]
    data["audit_records"] = records if records is not None else audit.load(data["task_id"])
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    title = html.escape(f"{result['task_id']} · 自主执行报告")
    return HTML_TEMPLATE.replace("__TITLE__", title).replace("__DATA__", payload)


HTML_TEMPLATE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>__TITLE__</title>
<style>
:root{--bg:#0f1216;--panel:#171c22;--line:#242c35;--fg:#e6edf3;--mut:#8b98a5;
--acc:#4ea1ff;--ok:#37d67a;--warn:#f2b93b;--bad:#ff5d5d}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);
font:14px/1.6 "Segoe UI",system-ui,"Microsoft YaHei",sans-serif}
header{padding:20px 28px;border-bottom:1px solid var(--line);display:flex;
gap:18px;align-items:baseline;flex-wrap:wrap}
h1{font-size:18px;margin:0;font-weight:600}
.sub{color:var(--mut);font-size:13px}
main{padding:22px 28px 60px;max-width:1240px;margin:0 auto}
nav{display:flex;gap:6px;margin-bottom:18px;flex-wrap:wrap}
nav button{background:var(--panel);border:1px solid var(--line);color:var(--fg);
padding:8px 16px;border-radius:8px;cursor:pointer;font-size:13px}
nav button.on{border-color:var(--acc);color:var(--acc)}
section{display:none}section.on{display:block}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:18px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px}
.card b{display:block;font-size:22px;font-weight:600}
.card span{color:var(--mut);font-size:12px}
table{width:100%;border-collapse:collapse;background:var(--panel);
border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:13px}
th,td{padding:9px 12px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mut);font-weight:500;font-size:12px}
tr:last-child td{border-bottom:0}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;
border:1px solid var(--line);color:var(--mut)}
.tag.ok{color:var(--ok);border-color:rgba(55,214,122,.4)}
.tag.bad{color:var(--bad);border-color:rgba(255,93,93,.4)}
.tag.warn{color:var(--warn);border-color:rgba(242,185,59,.4)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}
.ev{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.ev img{width:100%;display:block;background:#000;aspect-ratio:16/9;object-fit:cover}
.ev .body{padding:10px 12px;font-size:12px;color:var(--mut)}
.ev .body strong{color:var(--fg);display:block;margin-bottom:4px;font-size:13px}
.mono{font-family:Consolas,ui-monospace,monospace;font-size:12px}
.row{display:flex;gap:10px;padding:10px 12px;border-bottom:1px solid var(--line);
align-items:flex-start}
.row:last-child{border-bottom:0}
.row .n{color:var(--mut);min-width:34px}
.row .why{color:var(--mut);font-size:12px}
pre{background:var(--panel);border:1px solid var(--line);border-radius:10px;
padding:14px;overflow:auto;font-size:12px}
.empty{color:var(--mut);padding:18px;background:var(--panel);border:1px dashed var(--line);
border-radius:10px}
</style></head><body>
<header><h1 id="ttl"></h1><span class="sub" id="sub"></span></header>
<main>
<nav>
 <button data-t="overview" class="on">任务概览</button>
 <button data-t="progress">执行进度</button>
 <button data-t="evidence">证据链</button>
 <button data-t="replay">审计回放</button>
</nav>
<section id="overview" class="on"></section>
<section id="progress"></section>
<section id="evidence"></section>
<section id="replay"></section>
</main>
<script>
const D = __DATA__;
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const $ = id => document.getElementById(id);
document.title = D.task_id + " · 自主执行报告";
$("ttl").textContent = "市场监管自主执行 · " + D.task_id;
$("sub").textContent = D.instruction + "　|　" + D.created_at;
const ok = v => v ? '<span class="tag ok">达标</span>' : '<span class="tag bad">未达标</span>';

$("overview").innerHTML = `
<div class="cards">
 <div class="card"><b>${D.rounds}</b><span>自主执行轮次 / 上限20</span></div>
 <div class="card"><b>${D.cameras_scanned}</b><span>巡览摄像头</span></div>
 <div class="card"><b>${D.frames_judged}</b><span>视觉判定帧</span></div>
 <div class="card"><b>${D.events.length}</b><span>违规事件</span></div>
 <div class="card"><b>${(D.actions||[]).length}</b><span>平台写回动作</span></div>
 <div class="card"><b>${D.vision.latency_ms_max}ms</b><span>单段最大时延 ${ok(D.vision.latency_ok)}</span></div>
 <div class="card"><b>${(D.vision.unknown_ratio*100).toFixed(1)}%</b><span>UNKNOWN 占比</span></div>
 <div class="card"><b>${(D.platform.success_rate*100).toFixed(1)}%</b><span>工具调用成功率</span></div>
</div>
<h3>计划 DAG</h3>
<table><thead><tr><th>节点</th><th>名称</th><th>类型</th></tr></thead><tbody>
${D.plan.nodes.map(n=>`<tr><td class="mono">${esc(n.id)}</td><td>${esc(n.name)}</td>
<td class="mono">${esc(n.kind)}</td></tr>`).join("")}
</tbody></table>
<h3 style="margin-top:24px">恢复与留痕</h3>
<table><thead><tr><th>项</th><th>值</th></tr></thead><tbody>
<tr><td>转人工</td><td>${D.handoff ? '<span class="tag bad">是 · '+esc(D.handoff_reason)+'</span>' : '<span class="tag ok">否</span>'}</td></tr>
<tr><td>恢复事件</td><td>${D.recovery.incidents} 次故障 / 恢复 ${D.recovery.recovered} 次</td></tr>
<tr><td>审计</td><td class="mono">${esc(D.audit.file)} · ${D.audit.steps} 步</td></tr>
<tr><td>记忆</td><td>基线 ${D.memory.baselines} · 误报库 ${D.memory.false_positives} · 经验 ${D.memory.experience}</td></tr>
</tbody></table>`;

$("progress").innerHTML = D.timeline.map(t=>`
<div class="row"><div class="n">${t.round}</div><div>
 <strong>${esc(t.name)}</strong> <span class="tag">${esc(t.action)}</span>
 <span class="tag ${t.status==='ok'?'ok':(t.status==='recovered'?'warn':'bad')}">${esc(t.status)}</span>
 <div class="why">思考：${esc(t.thought)}</div>
 <div class="mono">观察：${esc(JSON.stringify(t.observation))}</div>
</div></div>`).join("");

const evs = D.events || [];
$("evidence").innerHTML = evs.length ? evs.map(e=>`
<div class="ev">
 ${e.frames[0] && e.frames[0].path ? `<img src="${esc(e.frames[0].path)}" alt="${esc(e.frames[0].name)}">` : ""}
 <div class="body"><strong>${esc(e.scene)} · ${esc(e.camera)}</strong>
  ${esc(e.shop_name||"")}<br>${esc(e.start_time)} → ${esc(e.end_time)}（${e.duration_s}s）<br>
  置信度 ${e.confidence} · 证据 ${e.frames.length} 帧<br>
  <span class="mono">${esc(e.note)}</span></div>
</div>`).join("") : '<div class="empty">本次任务未产生违规事件</div>';

$("replay").innerHTML = `<table><thead><tr><th>步</th><th>轮</th><th>工具</th><th>状态</th>
<th>耗时</th><th>理由</th><th>观察</th></tr></thead><tbody>
${(D.audit_records||[]).map(r=>`<tr><td class="mono">${r.step}</td>
<td class="mono">${esc(r.round)}</td><td class="mono">${esc(r.tool)}</td>
<td><span class="tag ${r.status==='ok'?'ok':(r.status==='recovered'?'warn':'bad')}">${esc(r.status)}</span></td>
<td class="mono">${r.duration_ms}ms</td><td>${esc(r.reason)}</td>
<td class="mono">${esc(JSON.stringify(r.result)).slice(0,240)}</td></tr>`).join("")}
</tbody></table>
<p class="sub">完整逐步审计（含请求/响应）见 <span class="mono">${esc(D.audit.file)}</span>，
接口 <span class="mono">GET /audit/${esc(D.task_id)}</span> 可返回逐条时间线。</p>
<pre>${esc(JSON.stringify({recovery:D.recovery, memory:D.memory, vision:D.vision,
 platform:D.platform, actions:D.actions}, null, 1))}</pre>`;

document.querySelectorAll("nav button").forEach(b=>b.onclick=()=>{
 document.querySelectorAll("nav button").forEach(x=>x.classList.remove("on"));
 b.classList.add("on");
 document.querySelectorAll("section").forEach(s=>s.classList.remove("on"));
 $(b.dataset.t).classList.add("on");
});
</script></body></html>"""


def write(result: dict) -> Path:
    mapping = prepare_evidence(result)
    config.OUT_DIR.mkdir(parents=True, exist_ok=True)
    path = config.OUT_DIR / f"{result['task_id']}.html"
    path.write_text(render(result, mapping), encoding="utf-8")
    return path
