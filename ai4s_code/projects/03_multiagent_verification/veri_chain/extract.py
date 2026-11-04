"""F-03 事实抽取：把段落转换为可引用的 claim（引用 + 论元 + 实体）。

设计要点
--------
* **只抽不写**：``quote`` 永远是原文的精确子串，任何字段都不改写原文；
* 引用区间默认取整段（官方段落索引），与样例 ``evidence_samples`` 的
  ``para_id`` 粒度一致；两端空白裁掉、偏移同步回写；
* 论元键沿用样例：时间 / 主体 / 内容 / 影响 / 地点 / 数值口径，键不固定；
* 去重键为 ``(doc_id, char_start, char_end)``，同一区间只保留一条。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .config import (
    RE_EDGE_SPACE,
    RE_LATIN,
    RE_NUMBER,
    RE_PLACE,
    RE_QUOTED,
    RE_SENTENCE,
    RE_TIME,
    Params,
)
from .corpus import Paragraph

#: 影响类断言的关键词
IMPACT_WORDS: tuple[str, ...] = (
    "导致",
    "造成",
    "致使",
    "引发",
    "引发",
    "死亡",
    "遇难",
    "伤亡",
    "失联",
    "受伤",
    "受损",
    "中断",
    "摧毁",
    "停运",
    "延误",
    "取消",
    "影响",
)
RE_IMPACT = re.compile("|".join(IMPACT_WORDS))


@dataclass
class Fact:
    """一条结构化事实（对应一段原文）。"""

    fact_id: str
    doc_id: str
    para_id: str
    quote: str
    char_start: int
    char_end: int
    fact_des: str
    argument: dict[str, str]
    entities: list[str] = field(default_factory=list)
    cluster_id: str = ""
    credibility: float = 0.5
    publish_time: str = ""
    title: str = ""
    # ---- 推理阶段填充 ----
    score: float = 0.0
    relevance: float = 0.0
    span_relevance: float = 0.0
    side: str = ""
    stance: str = "neutral"
    verdict_label: str = "partial_support"
    resolution_type: str = ""
    match_type: str = "exact"
    duplicated_paras: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "fact_id": self.fact_id,
            "doc_id": self.doc_id,
            "para_id": self.para_id,
            "quote": self.quote,
            "char_start": self.char_start,
            "char_end": self.char_end,
            "fact_des": self.fact_des,
            "argument": dict(self.argument),
            "entities": list(self.entities),
            "verdict_label": self.verdict_label,
            "resolution_type": self.resolution_type,
            "match_type": self.match_type,
            "cluster_id": self.cluster_id,
            "source_credibility": round(self.credibility, 4),
            "publish_time": self.publish_time,
        }

    @property
    def span(self) -> tuple[int, int]:
        return (self.char_start, self.char_end)


def _clean(text: str) -> str:
    """压缩空白，便于生成 fact_des；不用于引用字段。"""
    return re.sub(r"\s+", " ", text).strip(" |")


def _sentences(text: str) -> list[str]:
    return [s for s in RE_SENTENCE.split(text) if s.strip()]


def build_description(text: str, max_chars: int) -> str:
    """抽取式摘要：优先第一句，过短时补第二句，再按长度截断。"""
    sentences = _sentences(text)
    if not sentences:
        cleaned = _clean(text)
        return cleaned[: max_chars - 1] + "…" if len(cleaned) > max_chars else cleaned
    chosen = _clean(sentences[0])
    index = 1
    while len(chosen) < 36 and index < len(sentences):
        chosen += _clean(sentences[index])
        index += 1
        if len(chosen) >= 36:
            break
    if len(chosen) > max_chars:
        chosen = chosen[: max_chars - 1] + "…"
    return chosen


def extract_arguments(text: str, title: str) -> dict[str, str]:
    """按样例论元键抽取结构化信息；没有的键不强行填充。"""
    arguments: dict[str, str] = {}
    times = list(dict.fromkeys(RE_TIME.findall(text)))[:2]
    if times:
        arguments["时间"] = " / ".join(times)
    numbers = list(dict.fromkeys(RE_NUMBER.findall(text)))[:3]
    if numbers:
        arguments["数值口径"] = "、".join(numbers)
    places = list(dict.fromkeys(RE_PLACE.findall(text)))[:2]
    if places:
        arguments["地点"] = "、".join(places)
    subjects: list[str] = []
    if title:
        cleaned_title = _clean(title)
        if cleaned_title:
            subjects.append(cleaned_title[:32])
    for quoted in RE_QUOTED.findall(text):
        if len(subjects) >= 2:
            break
        if quoted not in subjects:
            subjects.append(quoted)
    if subjects:
        arguments["主体"] = "、".join(subjects)
    arguments["内容"] = build_description(text, 70)
    impact = next((s for s in _sentences(text) if RE_IMPACT.search(s)), "")
    if impact:
        arguments["影响"] = _clean(impact)[:90]
    return arguments


def extract_entities(text: str, title: str) -> list[str]:
    """实体列表：引号短语、英文专名、地名、时间点，去重后限量。"""
    entities: list[str] = []
    for key in RE_QUOTED.findall(text):
        if key not in entities:
            entities.append(key)
    for latin in RE_LATIN.findall(text):
        if latin.lower() not in {e.lower() for e in entities}:
            entities.append(latin)
    for place in RE_PLACE.findall(text):
        if place not in entities:
            entities.append(place)
    if title:
        for piece in re.split(r"[｜|\-—_/]", _clean(title)):
            piece = piece.strip()
            if 2 <= len(piece) <= 24 and piece not in entities:
                entities.append(piece)
    return entities[:12]


def fact_from_paragraph(
    paragraph: Paragraph, params: Params, fact_id: str = ""
) -> Fact:
    """把官方段落转为 Fact；引用区间裁掉两端空白但保持精确子串。"""
    text = paragraph.text
    left = 0
    right = len(text)
    while left < right and text[left].isspace():
        left += 1
    while right > left and text[right - 1].isspace():
        right -= 1
    quote = text[left:right]
    if not quote:
        quote = text
        left, right = 0, len(text)
    start = paragraph.char_start + left
    end = paragraph.char_start + right
    return Fact(
        fact_id=fact_id,
        doc_id=paragraph.doc_id,
        para_id=paragraph.para_id,
        quote=quote,
        char_start=start,
        char_end=end,
        fact_des=build_description(quote, params.fact_des_chars),
        argument=extract_arguments(quote, paragraph.title),
        entities=extract_entities(quote, paragraph.title),
        cluster_id=paragraph.cluster_id,
        credibility=paragraph.credibility,
        publish_time=paragraph.publish_time,
        title=paragraph.title,
    )


def dedupe_facts(facts: list[Fact]) -> list[Fact]:
    """按 ``(doc_id, char_start, char_end)`` 去重，保留分数最高者。"""
    best: dict[tuple[str, int, int], Fact] = {}
    for fact in facts:
        key = (fact.doc_id, fact.char_start, fact.char_end)
        current = best.get(key)
        if current is None or fact.score > current.score:
            best[key] = fact
    return sorted(best.values(), key=lambda f: (-f.score, f.doc_id, f.char_start))


def assign_fact_ids(facts: list[Fact], prefix: str = "fact") -> None:
    """按当前顺序分配稳定 fact_id（原地修改）。"""
    for index, fact in enumerate(facts, start=1):
        fact.fact_id = f"{prefix}_{index:03d}"


__all__ = [
    "Fact",
    "build_description",
    "extract_arguments",
    "extract_entities",
    "fact_from_paragraph",
    "dedupe_facts",
    "assign_fact_ids",
]
