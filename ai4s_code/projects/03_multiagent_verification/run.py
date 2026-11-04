"""批量分析入口（F-01~F-10、F-12）。

用法::

    python run.py                                   # 分析默认样例集全部专题
    python run.py --topic 王虹                       # 只分析名称包含“王虹”的专题
    python run.py --out out --no-html                # 只导出 JSON
    python run.py --param top_paragraphs=160         # 覆盖任意 Params 字段

输出（默认 ``out/``）：
* ``<专题>.json``：与样例 ``conclusions.json`` 同构的结论 + 依赖图 + 自检；
* ``<专题>.html``：离线可开的推理树页面（点击证据高亮原文）；
* ``index.json``：本次运行的专题清单与统计摘要。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

from veri_chain.config import DEFAULT_TOPICS_ROOT, PIPELINE_VERSION, Params
from veri_chain.corpus import list_topics
from veri_chain.export import export_json, render_html
from veri_chain.pipeline import analyze_topic

RE_SAFE = re.compile(r"[^\w\u4e00-\u9fff-]+")


def safe_name(name: str, fallback: str) -> str:
    """把专题名压成跨平台安全的文件名。"""
    cleaned = RE_SAFE.sub("-", name).strip("-")
    return (cleaned or fallback)[:80]


def parse_params(items: list[str]) -> Params:
    """解析 ``key=value`` 形式的参数覆盖，值按 JSON 规则推断类型。"""
    overrides: dict = {}
    for item in items:
        if "=" not in item:
            raise SystemExit(f"--param 需要 key=value 形式：{item!r}")
        key, raw = item.split("=", 1)
        try:
            value = json.loads(raw)
        except json.JSONDecodeError:
            value = raw
        overrides[key.strip()] = value
    return Params().with_overrides(overrides) if overrides else Params()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="赛道03：多智能体可信研判与证据链溯源")
    parser.add_argument("--topics-root", type=Path, default=DEFAULT_TOPICS_ROOT)
    parser.add_argument("--topic", action="append", default=[], help="专题名子串，可重复")
    parser.add_argument("--out", type=Path, default=Path("out"))
    parser.add_argument("--param", action="append", default=[], help="覆盖 Params，如 top_docs=30")
    parser.add_argument("--no-html", action="store_true", help="只导出 JSON")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)

    params = parse_params(args.param)
    topics = list_topics(args.topics_root)
    if args.topic:
        topics = [t for t in topics if any(key in t.name for key in args.topic)]
    if not topics:
        print(f"未找到专题：{args.topics_root}", file=sys.stderr)
        return 2

    args.out.mkdir(parents=True, exist_ok=True)
    entries: list[dict] = []
    started = time.perf_counter()
    for number, topic_path in enumerate(topics, start=1):
        begin = time.perf_counter()
        result = analyze_topic(topic_path, params)
        name = safe_name(result.topic, f"topic-{number}")
        json_path = export_json(result, args.out / f"{name}.json", params)
        html_path = None if args.no_html else render_html(result, args.out / f"{name}.html", params)
        elapsed = time.perf_counter() - begin
        if not args.quiet:
            print(
                f"[{number}/{len(topics)}] {result.topic} · {len(result.questions)} 问题 · "
                f"{result.stats.get('raw_documents', 0)} 篇/{result.stats.get('paragraphs', 0)} 段 · "
                f"{elapsed:.1f}s",
                flush=True,
            )
        entries.append(
            {
                "topic": result.topic,
                "json": str(json_path),
                "html": str(html_path) if html_path else None,
                "questions": len(result.questions),
                "stats": result.stats,
                "self_check": result.self_check,
                "seconds": round(elapsed, 2),
            }
        )

    index_path = args.out / "index.json"
    index_path.write_text(
        json.dumps(
            {
                "pipeline_version": PIPELINE_VERSION,
                "topics_root": str(args.topics_root),
                "params": params.to_dict(),
                "seconds": round(time.perf_counter() - started, 2),
                "topics": entries,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    if not args.quiet:
        print(f"完成：{len(entries)} 个专题 → {index_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
