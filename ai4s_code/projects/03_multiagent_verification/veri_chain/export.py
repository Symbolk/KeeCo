"""F-10 推理树可视化 + F-12 结果导出。

* :func:`export_json` 输出与样例 ``conclusions.json`` 同构的 JSON；
* :func:`render_html` 生成**单文件、离线可开**的推理树页面：
  左侧是 问题 → 子结论 → 证据 的依赖树，右侧是原文阅读器，
  点击任意证据会滚动到对应 ``char_start:char_end`` 并高亮原文。

只使用标准库；页面不依赖任何 CDN，便于答辩现场断网演示。
"""

from __future__ import annotations

import html
import json
from pathlib import Path

from .config import PIPELINE_VERSION, OUTPUT_FIELDS, Params
from .pipeline import TopicResult

#: HTML 中嵌入 JSON 时需要转义的序列
JSON_ESCAPES = (("</", "<\\/"), ("<!--", "<\\!--"))


def topic_payload(result: TopicResult, params: Params | None = None) -> dict:
    """组装导出载荷：统计 + 问题结论 + 被引用文档原文（供高亮）。"""
    params = params or Params()
    questions = []
    for item in result.questions:
        questions.append({field: item.get(field) for field in OUTPUT_FIELDS} | {
            "dependency_graph": item.get("dependency_graph", {}),
            "assertion_map": item.get("assertion_map", []),
            "self_check": item.get("self_check", {}),
        })

    used_docs: dict[str, dict] = {}
    for item in result.questions:
        for fact in item.get("supporting_facts", []) + item.get("conflicting_facts", []):
            doc_id = str(fact.get("doc_id", ""))
            if not doc_id or doc_id in used_docs:
                continue
            doc = result.corpus.doc_map.get(doc_id)
            if doc is None:
                continue
            used_docs[doc_id] = {
                "doc_id": doc.doc_id,
                "title": doc.title,
                "publish_time": doc.publish_time,
                "credibility": round(doc.credibility, 4),
                "content": doc.content,
            }
    return {
        "pipeline_version": PIPELINE_VERSION,
        "topic": result.topic,
        "params": params.to_dict(),
        "stats": result.stats,
        "self_check": result.self_check,
        "questions": questions,
        "documents": used_docs,
    }


def export_json(result: TopicResult, path: Path, params: Params | None = None) -> Path:
    """F-12：导出与样例 schema 同构的 JSON。"""
    payload = topic_payload(result, params)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return path


def _escape_json_for_html(text: str) -> str:
    for source, target in JSON_ESCAPES:
        text = text.replace(source, target)
    return text


def render_html(result: TopicResult, path: Path, params: Params | None = None) -> Path:
    """F-10：生成自包含推理树页面（点击证据高亮原文）。"""
    payload = _escape_json_for_html(
        json.dumps(topic_payload(result, params), ensure_ascii=False)
    )
    document = HTML_TEMPLATE.replace("__TITLE__", html.escape(result.topic))
    document = document.replace("__DATA__", payload)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(document, encoding="utf-8")
    return path


HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>推理树 · __TITLE__</title>
<style>
  :root {
    --bg: #0f1720; --panel: #16212c; --panel-2: #1c2a37; --line: #2a3a4a;
    --text: #e6edf3; --muted: #93a4b5; --accent: #4da3ff; --support: #3fb950;
    --conflict: #f0883e; --warn: #d29922;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text);
    font: 14px/1.7 "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; }
  header { padding: 14px 20px; border-bottom: 1px solid var(--line);
    display: flex; gap: 16px; align-items: baseline; flex-wrap: wrap; }
  header h1 { font-size: 18px; margin: 0; }
  header .meta { color: var(--muted); font-size: 12px; }
  main { display: grid; grid-template-columns: minmax(380px, 46%) 1fr; height: calc(100vh - 58px); }
  #tree { overflow: auto; padding: 16px; border-right: 1px solid var(--line); }
  #reader { overflow: auto; padding: 18px 22px; background: #0c131a; }
  .q-card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px;
    padding: 14px 16px; margin-bottom: 16px; }
  .q-card h2 { font-size: 15px; margin: 0 0 8px; line-height: 1.5; }
  .conclusion { color: #cfe3ff; background: var(--panel-2); border-left: 3px solid var(--accent);
    padding: 8px 12px; border-radius: 6px; margin: 10px 0; }
  .strategy { color: var(--muted); font-size: 12px; margin: 6px 0 10px; }
  .sub { margin: 8px 0 4px; color: var(--muted); font-size: 12px; letter-spacing: .5px; }
  .facts { display: flex; flex-direction: column; gap: 6px; }
  .fact { text-align: left; width: 100%; cursor: pointer; color: var(--text);
    background: var(--panel-2); border: 1px solid var(--line); border-left: 3px solid var(--support);
    border-radius: 6px; padding: 8px 10px; font: inherit; }
  .fact.conflict { border-left-color: var(--conflict); }
  .fact:hover { border-color: var(--accent); }
  .fact .fid { color: var(--muted); font-size: 11px; margin-right: 6px; }
  .fact .verdict { font-size: 11px; color: var(--support); margin-left: 6px; }
  .fact.conflict .verdict { color: var(--conflict); }
  .fact .quote { display: block; margin-top: 3px; color: #cdd9e5; font-size: 12.5px; }
  #reader h3 { margin: 0 0 4px; font-size: 15px; }
  #reader .doc-meta { color: var(--muted); font-size: 12px; margin-bottom: 12px; }
  #content { white-space: pre-wrap; word-break: break-word; font-size: 13.5px; line-height: 1.9; }
  mark { background: #ffd33d; color: #1a1a1a; padding: 1px 2px; border-radius: 3px; }
  .empty { color: var(--muted); }
  .badge { display: inline-block; font-size: 11px; padding: 1px 7px; border-radius: 10px;
    border: 1px solid var(--line); color: var(--muted); margin-right: 6px; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; height: auto; }
    #reader { border-top: 1px solid var(--line); max-height: 60vh; } }
</style>
</head>
<body>
<header>
  <h1>可信研判推理树 · <span id="topic"></span></h1>
  <span class="meta" id="stats"></span>
  <span class="meta">点击左侧证据 → 右侧原文高亮（逐字锚定）</span>
</header>
<main>
  <section id="tree"></section>
  <section id="reader"><p class="empty">选择左侧任意一条证据，查看其原文位置。</p></section>
</main>
<script>
const DATA = __DATA__;
document.getElementById("topic").textContent = DATA.topic;
const sc = DATA.self_check || {};
document.getElementById("stats").textContent =
  `文档 ${DATA.stats.raw_documents} → 独立簇 ${DATA.stats.unique_clusters} · ` +
  `证据 ${sc.total_facts || 0} 条 · 锚定成功率 ${((sc.anchor_success_rate || 1) * 100).toFixed(1)}%`;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function factButton(fact, isConflict) {
  const button = el("button", "fact" + (isConflict ? " conflict" : ""));
  button.appendChild(el("span", "fid", fact.fact_id || ""));
  button.appendChild(el("span", "", fact.fact_des || fact.quote || ""));
  button.appendChild(el("span", "verdict", fact.verdict_label || ""));
  button.addEventListener("click", () => showFact(fact));
  return button;
}

function showFact(fact) {
  const doc = DATA.documents[fact.doc_id];
  const reader = document.getElementById("reader");
  reader.innerHTML = "";
  if (!doc) {
    reader.appendChild(el("p", "empty", "未找到原文文档：" + fact.doc_id));
    return;
  }
  reader.appendChild(el("h3", "", doc.title || fact.doc_id));
  reader.appendChild(el("div", "doc-meta",
    `${doc.doc_id} · ${doc.publish_time || "时间未知"} · 来源可信度 ${doc.credibility}`));
  const start = Math.max(0, Math.min(fact.char_start, doc.content.length));
  const end = Math.max(start, Math.min(fact.char_end, doc.content.length));
  const content = el("div");
  content.id = "content";
  content.appendChild(document.createTextNode(doc.content.slice(0, start)));
  const mark = el("mark", "", doc.content.slice(start, end));
  content.appendChild(mark);
  content.appendChild(document.createTextNode(doc.content.slice(end)));
  reader.appendChild(content);
  mark.scrollIntoView({block: "center", behavior: "smooth"});
}

function renderQuestion(q, index) {
  const card = el("div", "q-card");
  card.appendChild(el("span", "badge", q.question_id || ""));
  card.appendChild(el("span", "badge", q.conclusion_id || ""));
  const title = el("h2", "", q.question || "");
  card.appendChild(title);
  card.appendChild(el("div", "conclusion", q.conclusion || "无结论"));
  const resolution = q.conflict_resolution || {};
  card.appendChild(el("div", "strategy",
    "消解策略：" + (resolution.strategy || []).join(" / ") +
    "；理由：" + (resolution.reason || "无")));

  const graph = q.dependency_graph || {};
  const subNodes = (graph.nodes || []).filter(n => n.type === "sub_conclusion");
  subNodes.forEach(node => {
    card.appendChild(el("div", "sub", `${node.id} · ${node.label}`));
  });

  const supportLabel = el("div", "sub", `支持证据（${(q.supporting_facts || []).length}）`);
  card.appendChild(supportLabel);
  const supportBox = el("div", "facts");
  (q.supporting_facts || []).forEach(f => supportBox.appendChild(factButton(f, false)));
  card.appendChild(supportBox);

  if ((q.conflicting_facts || []).length) {
    card.appendChild(el("div", "sub", `冲突/少数意见（${q.conflicting_facts.length}）`));
    const conflictBox = el("div", "facts");
    (q.conflicting_facts || []).forEach(f => conflictBox.appendChild(factButton(f, true)));
    card.appendChild(conflictBox);
  }
  return card;
}

const tree = document.getElementById("tree");
(DATA.questions || []).forEach(renderQuestion);
if (!(DATA.questions || []).length) {
  tree.appendChild(el("p", "empty", "没有可展示的问题结论。"));
}
</script>
</body>
</html>
"""


__all__ = ["topic_payload", "export_json", "render_html"]
