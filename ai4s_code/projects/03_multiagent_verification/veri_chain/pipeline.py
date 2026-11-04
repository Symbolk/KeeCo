"""端到端编排：一个专题的文档 → 证据 → 立场 → 消解 → 结论 → 依赖图。

本模块只负责“流程与选择策略”，具体算法分别落在
:mod:`veri_chain.corpus` / :mod:`veri_chain.retrieve` / :mod:`veri_chain.extract`
/ :mod:`veri_chain.analyze` / :mod:`veri_chain.anchor`，便于单独测试与替换。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime
from difflib import SequenceMatcher
from pathlib import Path

from .analyze import (
    QuestionSpec,
    Resolution,
    build_conclusion,
    build_dag,
    parse_question,
    resolve_conflict,
    retrieval_terms,
    score_facts,
    validate_dag,
)
from .anchor import anchor_fact, self_check
from .config import (
    CONTRAST_WORDS,
    NEGATION_WORDS,
    STRATEGY_CREDIBILITY,
    STRATEGY_OTHER,
    STRATEGY_PRIORITY,
    STRATEGY_RECENT,
    VERDICT_NEUTRAL,
    Params,
)
from .corpus import TopicCorpus, build_corpus, load_questions, parse_time, simhash64, hamming
from .extract import Fact, assign_fact_ids, fact_from_paragraph
from .retrieve import Candidate, HybridIndex, tokenize

RE_NUMERIC = re.compile(
    r"\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}时\d{1,2}分|\d+(?:\.\d+)?(?:%|％|万|亿|人|元|公里|米|岁|次|架|吨)"
)
RE_SENTENCE_SPLIT = re.compile(r"(?<=[。！？!?；;\n])")
RE_SENTENCE_BOUNDARY = re.compile(r"[。！？!?；;\n]")


def _sentence_spans(text: str) -> list[tuple[int, int]]:
    """返回句子在 text 中的 (start, end) 区间，保留句末标点。"""
    spans: list[tuple[int, int]] = []
    start = 0
    for match in RE_SENTENCE_BOUNDARY.finditer(text):
        if match.end() > start:
            spans.append((start, match.end()))
        start = match.end()
    if start < len(text):
        spans.append((start, len(text)))
    return spans


def _span_coverage(terms: list[str], text: str, idf) -> tuple[float, int]:
    """IDF 加权词项覆盖率 + 命中词项个数，用于句级相关度。"""
    if not terms or not text:
        return 0.0, 0
    token_set = set(tokenize(text))
    total = 0.0
    hit = 0.0
    hits = 0
    for term in terms:
        weight = idf(term)
        total += weight
        if term in token_set:
            hit += weight
            hits += 1
    coverage = hit / total if total else 0.0
    return coverage, hits


def narrow_facts(
    facts: list[Fact], corpus: TopicCorpus, index, terms: list[str], params: Params
) -> None:
    """把长段落引用收窄为“与问题最相关的 1~3 句”，提高证据精度。

    短段落保持整段引用，避免把一句话从上下文中割裂；长段落（>300 字符）
    才做句窗选择。引用始终是原文精确子串。
    """
    idf = index.para_bm25.idf
    doc_map = corpus.doc_map
    for fact in facts:
        doc = doc_map.get(fact.doc_id)
        if doc is None:
            continue
        text = doc.content[fact.char_start : fact.char_end]
        if len(text) <= 300:
            coverage, hits = _span_coverage(terms, text, idf)
            fact.span_relevance = coverage if hits >= 2 else min(coverage, 0.04)
            continue
        spans = _sentence_spans(text)
        if len(spans) <= 1:
            coverage, hits = _span_coverage(terms, text, idf)
            fact.span_relevance = coverage if hits >= 2 else min(coverage, 0.04)
            continue
        best: tuple[float, float, int, int, int] | None = None
        for start_index in range(len(spans)):
            for count in (1, 2, 3):
                if start_index + count > len(spans):
                    break
                start = spans[start_index][0]
                end = spans[start_index + count - 1][1]
                if count > 1 and end - start > 360:
                    break
                piece = text[start:end]
                coverage, hits = _span_coverage(terms, piece, idf)
                # 命中词项越多越可能是“真正回答问题的句子”，避免被单个稀有词带偏
                value = coverage + 0.03 * min(hits, 5) + 0.04 * (count - 1)
                if len(piece) < 20:
                    value -= 0.05
                if best is None or value > best[0]:
                    best = (value, coverage, hits, start, end)
        if best is None:
            coverage, hits = _span_coverage(terms, text, idf)
            fact.span_relevance = coverage if hits >= 2 else min(coverage, 0.04)
            continue
        _, coverage, hits, start, end = best
        piece = text[start:end]
        left = len(piece) - len(piece.lstrip())
        right = len(piece.rstrip())
        piece = piece[left:right]
        if not piece:
            fact.span_relevance = min(coverage, 0.04)
            continue
        fact.quote = piece
        fact.char_start = fact.char_start + start + left
        fact.char_end = fact.char_start + len(piece)
        fact.span_relevance = coverage if hits >= 2 else min(coverage, 0.04)
        fact.fact_des = _best_sentence(piece, set(terms), params.fact_des_chars)


@dataclass
class TopicResult:
    """一个专题的完整分析结果。"""

    topic: str
    stats: dict
    questions: list[dict]
    self_check: dict
    corpus: TopicCorpus
    index: HybridIndex
    facts: dict[str, Fact] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "topic": self.topic,
            "stats": dict(self.stats),
            "self_check": dict(self.self_check),
            "questions": list(self.questions),
        }


def _numeric_signature(text: str) -> set[str]:
    return set(RE_NUMERIC.findall(text))


def _best_sentence(quote: str, terms: set[str], max_chars: int) -> str:
    """在段落内挑选与问题最贴近的句子，作为可读的 fact_des。"""
    sentences = [s.strip() for s in RE_SENTENCE_SPLIT.split(quote) if s.strip()]
    if not sentences:
        return quote[:max_chars]
    best_index = 0
    best_score = -1.0
    for index, sentence in enumerate(sentences):
        tokens = set(tokenize(sentence))
        overlap = len(tokens & terms) / max(1, len(tokens | terms))
        numeric = len(_numeric_signature(sentence))
        score = overlap * 2.0 + min(0.5, numeric * 0.12)
        # 过短句子（标题、页眉）降权
        if len(sentence) < 12:
            score -= 0.3
        if score > best_score:
            best_score = score
            best_index = index
    chosen = sentences[best_index]
    if len(chosen) < 30 and best_index + 1 < len(sentences):
        chosen += sentences[best_index + 1]
    chosen = re.sub(r"\s+", " ", chosen).strip(" |")
    if len(chosen) > max_chars:
        chosen = chosen[: max_chars - 1] + "…"
    return chosen


def refine_descriptions(facts: list[Fact], spec: QuestionSpec, params: Params) -> None:
    """把 fact_des 从“段落首句”改写为“与问题最相关的句子”。"""
    terms = set(spec.terms) | set(tokenize(spec.question))
    for fact in facts:
        description = _best_sentence(fact.quote, terms, params.fact_des_chars)
        if description:
            fact.fact_des = description


def dedupe_similar_facts(facts: list[Fact], params: Params) -> list[Fact]:
    """段落级 SimHash 去重：同源转载/微改写的段落只保留分数最高的一条。"""
    ranked = sorted(facts, key=lambda f: (-f.score, f.para_id))
    signatures: list[int] = []
    kept: list[Fact] = []
    for fact in ranked:
        signature = simhash64(fact.quote, max_samples=params.simhash_max_samples)
        if any(
            hamming(signature, kept_signature) <= params.hamming_threshold
            for kept_signature in signatures
        ):
            continue
        signatures.append(signature)
        kept.append(fact)
    return kept


def _share_signature(left: Fact, right: Fact) -> bool:
    """两条事实是否指向同一口径（共享数值/时间、核心词或近似措辞）。"""
    nums = _numeric_signature(left.quote) & _numeric_signature(right.quote)
    if nums:
        return True
    left_tokens = set(tokenize(left.fact_des)) - set(tokenize(left.title))
    right_tokens = set(tokenize(right.fact_des)) - set(tokenize(right.title))
    if not left_tokens or not right_tokens:
        return False
    overlap = len(left_tokens & right_tokens) / len(left_tokens | right_tokens)
    if overlap >= 0.12:
        return True
    # 短句容易因分词稀释而漏判，补充近似措辞判断
    ratio = SequenceMatcher(None, left.fact_des, right.fact_des).ratio()
    return ratio >= 0.35


def _pick_choice_evidence(
    facts: list[Fact], spec: QuestionSpec, params: Params
) -> tuple[list[Fact], list[Fact], str, Resolution] | None:
    """按选项两侧分票；证据不足时返回 None，交由开放模式处理。"""
    side_a = [
        f
        for f in facts
        if f.side == "A"
        and f.verdict_label != VERDICT_NEUTRAL
        and f.relevance >= params.min_fact_relevance
    ]
    side_b = [
        f
        for f in facts
        if f.side == "B"
        and f.verdict_label != VERDICT_NEUTRAL
        and f.relevance >= params.min_fact_relevance
    ]
    if not side_a and not side_b:
        return None
    winner, resolution = resolve_conflict(spec, side_a, side_b, params)
    scores = resolution.scores
    weight_a = scores["A"]["weight"]
    weight_b = scores["B"]["weight"]
    total = weight_a + weight_b
    if total <= 0:
        return None
    margin = abs(weight_a - weight_b) / total
    if margin < params.decision_margin:
        return None
    win_facts = side_a if winner == "A" else side_b
    lose_facts = side_b if winner == "A" else side_a
    if len(win_facts) < 1:
        return None
    win_sorted = sorted(win_facts, key=lambda f: (-f.score, -f.relevance, f.para_id))
    lose_sorted = sorted(lose_facts, key=lambda f: (-f.score, -f.relevance, f.para_id))
    supporting = _select_facts(win_sorted, params, params.support_max)
    if len(win_facts) > 1 and len(supporting) < 2:
        # 至少保留两条支持证据，避免单段长文包打天下
        for fact in win_sorted:
            if all(fact.para_id != f.para_id for f in supporting):
                supporting.append(fact)
    conflicting = _select_facts(lose_sorted, params, params.conflict_max)
    if not supporting:
        return None
    return supporting, conflicting, winner, resolution


def _anchor_tokens(fact: Fact) -> set[str]:
    """一条证据的信息锚点：数值/时间 + 实词，用来判断两条证据是否在讲同一件事。"""
    return set(tokenize(fact.quote)) | set(_numeric_signature(fact.quote))


def _select_facts(
    ranked: list[Fact],
    params: Params,
    limit: int,
    floor: float = 0.0,
    diversity: float | None = None,
) -> list[Fact]:
    """按边际信息挑选证据（MMR）。

    证据链的价值在于“每条都补一个新锚点”，而不是四段话重复同一个数字或
    同一句措辞。因此每选一条都对与已选证据的锚点重合度打折，让不同信源、
    不同论元的段落有机会进入结论。
    """
    if diversity is None:
        diversity = params.selection_diversity
    pool = [f for f in ranked if f.relevance >= floor]
    if not pool or limit <= 0:
        return []

    anchors = {(f.para_id, f.char_start): _anchor_tokens(f) for f in pool}
    chosen: list[Fact] = []
    chosen_anchors: list[set[str]] = []
    chosen_keys: set[tuple[str, int]] = set()
    counts: dict[str, int] = {}

    while len(chosen) < limit:
        best: Fact | None = None
        best_value = -1.0
        best_anchors: set[str] = set()
        for fact in pool:
            key = (fact.para_id, fact.char_start)
            if key in chosen_keys:
                continue
            if counts.get(fact.cluster_id, 0) >= params.max_per_cluster:
                continue
            current = anchors[key]
            overlap = 0.0
            for existing in chosen_anchors:
                union = len(current | existing)
                if union:
                    overlap = max(overlap, len(current & existing) / union)
            value = fact.score * (1.0 - diversity * overlap)
            if value > best_value:
                best, best_value, best_anchors = fact, value, current
        if best is None:
            break
        chosen.append(best)
        chosen_keys.add((best.para_id, best.char_start))
        chosen_anchors.append(best_anchors)
        counts[best.cluster_id] = counts.get(best.cluster_id, 0) + 1
    return chosen


def _cluster_diverse(facts: list[Fact], params: Params, limit: int) -> list[Fact]:
    chosen: list[Fact] = []
    counts: dict[str, int] = {}
    for fact in facts:
        count = counts.get(fact.cluster_id, 0)
        if count >= params.max_per_cluster:
            continue
        chosen.append(fact)
        counts[fact.cluster_id] = count + 1
        if len(chosen) >= limit:
            break
    return chosen


def _pick_open_evidence(
    facts: list[Fact], spec: QuestionSpec, params: Params
) -> tuple[list[Fact], list[Fact], Resolution]:
    """开放型问题：选最可信的“主线事实”，并把异口径事实列为少数意见。"""
    ranked = sorted(
        facts,
        key=lambda f: (-f.score, -f.relevance, f.para_id),
    )
    relevant = [f for f in ranked if f.relevance >= params.min_fact_relevance]
    lead = relevant[0] if relevant else None
    if lead is None:
        resolution = Resolution([STRATEGY_OTHER], "", [], "未检索到与问题足够相关的可核查证据")
        return [], [], resolution

    threshold = max(params.min_fact_relevance, 0.5 * lead.relevance)
    # 开放型问题最多 4 条：实测放到 6 条只增加输出、不增加命中（P 0.268→0.220）
    limit = min(4, params.support_max)
    supporting = [lead] + _select_facts(
        [f for f in ranked if f is not lead], params, limit - 1, threshold
    )

    support_ids = {(f.doc_id, f.char_start, f.char_end) for f in supporting}
    minority: list[Fact] = []
    for fact in ranked:
        if (fact.doc_id, fact.char_start, fact.char_end) in support_ids:
            continue
        if fact.relevance < max(params.min_fact_relevance, 0.35 * lead.relevance):
            continue
        numeric = _numeric_signature(fact.quote)
        lead_numeric = _numeric_signature(lead.quote)
        contradictory = bool(numeric and lead_numeric and not (numeric & lead_numeric))
        if contradictory or any(word in fact.quote for word in NEGATION_WORDS + CONTRAST_WORDS):
            minority.append(fact)
        if len(minority) >= min(3, params.conflict_max):
            break
    # 没有显式矛盾时不硬凑“少数意见”：把无关的高分段落标成冲突证据只会
    # 制造伪分歧，宁可如实输出“未发现实质冲突”。
    conflicting = _cluster_diverse(minority, params, params.conflict_max)

    strategies: list[str] = []
    reasons: list[str] = []
    if conflicting:
        best_minority = max(conflicting, key=lambda f: f.credibility)
        if lead.credibility - best_minority.credibility >= 0.04:
            strategies.append(STRATEGY_PRIORITY)
            reasons.append(
                f"主线证据来源可信度 {lead.credibility:.2f} 高于少数意见 {best_minority.credibility:.2f}"
            )
        lead_time = _time_value(lead.publish_time)
        minority_time = _time_value(best_minority.publish_time)
        if lead_time and minority_time and (minority_time - lead_time).days >= 3:
            strategies.append(STRATEGY_RECENT)
            reasons.append("主线证据时间更晚，属后续补充或更正")
        if len(lead.argument) > len(best_minority.argument):
            strategies.append(STRATEGY_CREDIBILITY)
            reasons.append("主线证据论元更完整")
        if not strategies:
            strategies.append(STRATEGY_OTHER)
            reasons.append("按来源独立性与论元具体度综合取舍")
    resolution = Resolution(
        strategies=strategies or [STRATEGY_OTHER],
        winner=lead.fact_id,
        minority=[f.fact_id for f in conflicting],
        reason="；".join(reasons) if reasons else "未发现需要裁决的实质冲突",
    )
    return supporting, conflicting, resolution


def _time_value(value: str) -> datetime | None:
    from .corpus import parse_time

    return parse_time(value)


def _assign_resolution_types(
    conflicting: list[Fact], resolution: Resolution, supporting: list[Fact]
) -> None:
    """为每条少数意见标注消解策略（与样例 resolution_type 取值一致）。"""
    primary = resolution.strategies[0] if resolution.strategies else STRATEGY_OTHER
    lead = supporting[0] if supporting else None
    for fact in conflicting:
        if lead is None:
            fact.resolution_type = primary
            continue
        if lead.credibility - fact.credibility >= 0.04:
            fact.resolution_type = STRATEGY_PRIORITY
        elif _time_value(lead.publish_time) and _time_value(fact.publish_time):
            lead_time = _time_value(lead.publish_time)
            fact_time = _time_value(fact.publish_time)
            if lead_time and fact_time and (fact_time - lead_time).days >= 3:
                fact.resolution_type = STRATEGY_RECENT
            elif len(lead.argument) > len(fact.argument):
                fact.resolution_type = STRATEGY_CREDIBILITY
            else:
                fact.resolution_type = primary
        elif len(lead.argument) > len(fact.argument):
            fact.resolution_type = STRATEGY_CREDIBILITY
        else:
            fact.resolution_type = primary


def _evidence_clusters(corpus: TopicCorpus, facts: list[Fact]) -> dict[str, list[str]]:
    """按样例契约输出“代表文档 → 同簇转载文档”。"""
    representatives = {
        doc.cluster_id: doc.doc_id for doc in corpus.documents if doc.is_representative
    }
    output: dict[str, list[str]] = {}
    for fact in facts:
        cluster_id = fact.cluster_id
        if not cluster_id:
            continue
        key = representatives.get(cluster_id, fact.doc_id)
        output.setdefault(key, sorted(corpus.clusters.get(cluster_id, [key])))
    return output


def analyze_question(
    corpus: TopicCorpus,
    index: HybridIndex,
    question: dict,
    params: Params,
    conclusion_index: int = 1,
) -> tuple[dict, list[Fact]]:
    """分析单个问题，返回（输出契约字典，事实列表）。"""
    question_id = str(question.get("question_id", f"q_{conclusion_index:03d}"))
    text = str(question["question"])
    spec = parse_question(text)
    candidates: list[Candidate] = index.search(text, retrieval_terms(spec))
    facts = [fact_from_paragraph(candidate.paragraph, params) for candidate in candidates]
    # 长段落只保留与问题最相关的 1~3 句，再对收窄后的引用做精确锚定
    narrow_facts(facts, corpus, index, spec.terms, params)

    # 引用先锚定，后续打分/选择都基于已校验的区间
    doc_map = corpus.doc_map
    anchored: list[Fact] = []
    for fact in facts:
        doc = doc_map.get(fact.doc_id)
        if doc is None:
            continue
        result = anchor_fact(
            doc.content,
            fact,
            params,
            search_low=max(0, fact.char_start - 8),
            search_high=min(len(doc.content), fact.char_end + 8),
        )
        if result.ok:
            anchored.append(fact)
    facts = anchored
    reference = max(
        (doc.timestamp for doc in corpus.documents if doc.timestamp), default=None
    )
    score_facts(facts, spec, index, reference, params)
    refine_descriptions(facts, spec, params)
    facts = dedupe_similar_facts(facts, params)

    if spec.kind == "choice":
        picked = _pick_choice_evidence(facts, spec, params)
        if picked is not None:
            supporting, conflicting, winner, resolution = picked
        else:
            spec.kind = "open"
            supporting, conflicting, resolution = _pick_open_evidence(facts, spec, params)
            winner = ""
    else:
        supporting, conflicting, resolution = _pick_open_evidence(facts, spec, params)
        winner = ""

    # 互斥性兜底：同一区间不得同时出现在两侧
    conflict_spans = {(f.doc_id, f.char_start, f.char_end) for f in conflicting}
    supporting = [
        f for f in supporting if (f.doc_id, f.char_start, f.char_end) not in conflict_spans
    ]
    supporting = supporting[: params.support_max]
    conflicting = conflicting[: params.conflict_max]

    # 稳定 fact_id：支持侧在前，冲突侧在后
    ordered = supporting + conflicting
    assign_fact_ids(ordered)
    resolution.winner = supporting[0].fact_id if supporting else ""
    resolution.minority = [f.fact_id for f in conflicting]
    _assign_resolution_types(conflicting, resolution, supporting)

    conclusion_id = f"CL{conclusion_index}"
    conclusion, assertion_map = build_conclusion(
        spec, winner, supporting, conflicting, resolution, params
    )
    dag = build_dag(conclusion_id, spec, supporting, conflicting, resolution, params)
    dag_problems = validate_dag(dag, {f.fact_id for f in supporting})

    report = self_check(corpus, supporting, conflicting)
    if report.failed or report.dual_side:
        supporting = [f for f in supporting if f.fact_id not in report.dual_side]
        conflicting = [f for f in conflicting if f.fact_id not in report.dual_side]
        assign_fact_ids(supporting + conflicting)
        resolution.winner = supporting[0].fact_id if supporting else ""
        resolution.minority = [f.fact_id for f in conflicting]
        _assign_resolution_types(conflicting, resolution, supporting)
        conclusion, assertion_map = build_conclusion(
            spec, winner, supporting, conflicting, resolution, params
        )
        dag = build_dag(conclusion_id, spec, supporting, conflicting, resolution, params)
        dag_problems = validate_dag(dag, {f.fact_id for f in supporting})
        report = self_check(corpus, supporting, conflicting)

    output = {
        "question_id": question_id,
        "question": text,
        "conclusion_id": conclusion_id,
        "conclusion": conclusion,
        "supporting_facts": [f.to_dict() for f in supporting],
        "conflicting_facts": [f.to_dict() for f in conflicting],
        "conflict_resolution": resolution.to_dict(),
        "evidence_clusters": _evidence_clusters(corpus, supporting + conflicting),
        "depends_on": dag["depends_on"],
        "dependency_graph": dag,
        "assertion_map": assertion_map,
        "question_spec": spec.to_dict(),
        "retrieval": [
            {
                "para_id": candidate.paragraph.para_id,
                "doc_id": candidate.paragraph.doc_id,
                "bm25": round(candidate.bm25, 4),
                "cosine": round(candidate.cosine, 4),
                "rrf": round(candidate.rrf, 6),
            }
            for candidate in candidates[:10]
        ],
        "self_check": report.to_dict(),
        "dag_problems": dag_problems,
    }
    return output, supporting + conflicting


def analyze_topic(
    path: Path,
    params: Params | None = None,
    questions: list[dict] | None = None,
) -> TopicResult:
    """分析一个专题目录。``questions`` 为空时从 conclusions.json 只读问题文本。"""
    params = params or Params()
    corpus = build_corpus(Path(path), params)
    index = HybridIndex(corpus, params)
    if questions is None:
        questions = load_questions(Path(path))
    outputs: list[dict] = []
    all_facts: dict[str, Fact] = {}
    for number, question in enumerate(questions, start=1):
        output, facts = analyze_question(corpus, index, question, params, number)
        outputs.append(output)
        for fact in facts:
            all_facts[fact.fact_id] = fact
    summary = _aggregate_self_check(outputs)
    return TopicResult(
        topic=corpus.name,
        stats=dict(corpus.stats),
        questions=outputs,
        self_check=summary,
        corpus=corpus,
        index=index,
        facts=all_facts,
    )


def _aggregate_self_check(outputs: list[dict]) -> dict:
    total = exact = fuzzy = failed = 0
    dual = 0
    for output in outputs:
        report = output.get("self_check", {})
        total += report.get("total_facts", 0)
        exact += report.get("exact", 0)
        fuzzy += report.get("fuzzy", 0)
        failed += report.get("failed", 0)
        dual += len(report.get("dual_side", []))
    return {
        "total_facts": total,
        "exact": exact,
        "fuzzy": fuzzy,
        "failed": failed,
        "dual_side": dual,
        "anchor_success_rate": round((exact + fuzzy) / total, 4) if total else 1.0,
    }


def analyze_all(
    root: Path,
    params: Params | None = None,
    progress: bool = False,
) -> list[TopicResult]:
    """批量分析根目录下所有专题。"""
    from .corpus import list_topics

    results: list[TopicResult] = []
    for topic_path in list_topics(root):
        if progress:
            print(f"[analyze] {topic_path.name}", flush=True)
        results.append(analyze_topic(topic_path, params))
    return results


__all__ = ["TopicResult", "analyze_question", "analyze_topic", "analyze_all"]
