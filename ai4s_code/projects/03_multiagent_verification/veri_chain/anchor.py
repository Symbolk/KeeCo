"""F-08 逐字锚定与全量自检。

规则
----
1. 先做精确子串搜索：``content.find(quote, search_from)``；
2. 失败则做**窗口模糊匹配**（difflib），相似度 ≥ ``fuzzy_ratio`` 时取原文
   对应片段覆盖 ``quote`` —— 这样输出永远满足
   ``content[char_start:char_end] == quote``；
3. 仍失败则丢弃该证据并登记 ``anchor_failed``，绝不输出伪造区间。

``self_check`` 会做三件事：
* 校验每条输出引用可精确回原文；
* 校验同一事实不会同时出现在 supporting 与 conflicting；
* 统计精确/模糊/失败数量，供导出与评测展示。
"""

from __future__ import annotations

import difflib
from dataclasses import dataclass, field

from .config import Params
from .corpus import TopicCorpus
from .extract import Fact


@dataclass
class AnchorResult:
    fact: Fact
    ok: bool
    match_type: str
    note: str = ""


@dataclass
class SelfCheckReport:
    total_facts: int = 0
    exact: int = 0
    fuzzy: int = 0
    failed: int = 0
    dual_side: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    failures: list[dict] = field(default_factory=list)

    @property
    def success_rate(self) -> float:
        checked = self.exact + self.fuzzy + self.failed
        return (self.exact + self.fuzzy) / checked if checked else 1.0

    def to_dict(self) -> dict:
        return {
            "total_facts": self.total_facts,
            "exact": self.exact,
            "fuzzy": self.fuzzy,
            "failed": self.failed,
            "success_rate": round(self.success_rate, 4),
            "dual_side": list(self.dual_side),
            "missing": list(self.missing),
            "failures": list(self.failures),
        }


def _fuzzy_locate(content: str, quote: str, low: int, high: int, ratio: float):
    """在 [low, high] 窗口内用 difflib 找最相似片段；返回精确区间或 None。"""
    window = content[low:high]
    if not window:
        return None
    compact = quote.strip()
    if not compact:
        return None
    matcher = difflib.SequenceMatcher(None, window, compact, autojunk=False)
    block = matcher.find_longest_match(0, len(window), 0, len(compact))
    if block.size < max(8, int(len(compact) * ratio)):
        return None
    start = low + block.a
    end = low + block.a + block.size
    return start, end


def anchor_fact(
    content: str,
    fact: Fact,
    params: Params,
    search_low: int = 0,
    search_high: int | None = None,
) -> AnchorResult:
    """为单条事实定位引用；成功时原地更新 ``char_start/char_end/quote``。"""
    quote = fact.quote
    if not quote:
        return AnchorResult(fact=fact, ok=False, match_type="failed", note="空引用")
    high = len(content) if search_high is None else min(len(content), search_high)
    low = max(0, search_low)

    position = content.find(quote, low, high)
    if position >= 0:
        fact.char_start = position
        fact.char_end = position + len(quote)
        fact.quote = content[fact.char_start : fact.char_end]
        fact.match_type = "exact"
        return AnchorResult(fact=fact, ok=True, match_type="exact")

    # 全文档再试一次（段落偏移可能有轻微漂移）
    position = content.find(quote)
    if position >= 0:
        fact.char_start = position
        fact.char_end = position + len(quote)
        fact.quote = content[fact.char_start : fact.char_end]
        fact.match_type = "exact"
        return AnchorResult(fact=fact, ok=True, match_type="exact", note="整篇回搜命中")

    located = _fuzzy_locate(content, quote, low, high, params.fuzzy_ratio)
    if located is None:
        return AnchorResult(fact=fact, ok=False, match_type="failed", note="精确与模糊匹配均失败")
    start, end = located
    fact.char_start = start
    fact.char_end = end
    fact.quote = content[start:end]
    fact.match_type = "fuzzy"
    return AnchorResult(fact=fact, ok=True, match_type="fuzzy", note="模糊定位后改写为原文片段")


def verify_fact_content(content: str, fact: Fact) -> bool:
    """硬校验：``content[start:end] == quote``。"""
    if fact.char_start < 0 or fact.char_end > len(content):
        return False
    return content[fact.char_start : fact.char_end] == fact.quote


def self_check(
    corpus: TopicCorpus,
    supporting: list[Fact],
    conflicting: list[Fact],
) -> SelfCheckReport:
    """对一条结论的支持/冲突证据做全量自检。"""
    report = SelfCheckReport()
    seen: set[str] = set()
    doc_map = corpus.doc_map
    for fact in supporting + conflicting:
        report.total_facts += 1
        key = (fact.doc_id, fact.char_start, fact.char_end)
        if key in seen:
            continue
        seen.add(key)
        doc = doc_map.get(fact.doc_id)
        if doc is None:
            report.failed += 1
            report.failures.append(
                {"fact_id": fact.fact_id, "reason": "doc_id 不存在", "doc_id": fact.doc_id}
            )
            continue
        if verify_fact_content(doc.content, fact):
            if fact.match_type == "fuzzy":
                report.fuzzy += 1
            else:
                report.exact += 1
        else:
            report.failed += 1
            report.failures.append(
                {
                    "fact_id": fact.fact_id,
                    "reason": "content[start:end] != quote",
                    "doc_id": fact.doc_id,
                    "char_start": fact.char_start,
                    "char_end": fact.char_end,
                }
            )
    support_ids = {f.fact_id for f in supporting}
    conflict_ids = {f.fact_id for f in conflicting}
    support_spans = {(f.doc_id, f.char_start, f.char_end) for f in supporting}
    conflict_spans = {(f.doc_id, f.char_start, f.char_end) for f in conflicting}
    report.dual_side = sorted(support_ids & conflict_ids) + [
        f"{doc_id}@{start}:{end}" for doc_id, start, end in support_spans & conflict_spans
    ]
    return report


def verify_all(corpus: TopicCorpus, facts: list[Fact]) -> SelfCheckReport:
    """对一批事实做全局锚定自检（不涉及支持/冲突归属）。"""
    report = SelfCheckReport()
    doc_map = corpus.doc_map
    for fact in facts:
        report.total_facts += 1
        doc = doc_map.get(fact.doc_id)
        if doc is None:
            report.failed += 1
            report.failures.append({"fact_id": fact.fact_id, "reason": "doc_id 不存在"})
        elif verify_fact_content(doc.content, fact):
            if fact.match_type == "fuzzy":
                report.fuzzy += 1
            else:
                report.exact += 1
        else:
            report.failed += 1
            report.failures.append(
                {
                    "fact_id": fact.fact_id,
                    "reason": "content[start:end] != quote",
                }
            )
    return report


__all__ = [
    "AnchorResult",
    "SelfCheckReport",
    "anchor_fact",
    "verify_fact_content",
    "self_check",
    "verify_all",
]
