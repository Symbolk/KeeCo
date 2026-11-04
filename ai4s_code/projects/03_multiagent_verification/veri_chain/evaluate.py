"""F-11 留一专题评测：证据精确率/召回、锚定成功率、结论要素覆盖、冲突识别率。

评测协议
--------
* **留一专题（LOTO）**：6 个专题轮换，1 个作测试、其余 5 个作训练/调参；
* **调参范围只有一个阈值** ``min_option_coverage``，在训练专题上按证据 F1
  择优，再原样用于留出专题——留出专题的标注不参与任何推理决策；
* 本项目为**规则管线、无训练参数**，因此 LOTO 的真实作用是对该阈值做
  跨域稳健性检验；README 会如实说明这一点，不夸大为“模型泛化”。

标签使用边界
------------
仅本模块（评测阶段）读取 ``conclusions.json`` 的结论与证据标注、
``evidence_samples.json`` 的证据全文区间；推理链路
（``pipeline``/``analyze``/``retrieve``/``extract``）从不接触这些字段。
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

from .config import (
    ACCEPTANCE,
    CONCLUSIONS,
    EVIDENCE_SAMPLES,
    PIPELINE_VERSION,
    STRATEGIES,
    Params,
)
from .corpus import list_topics, normalize_for_fingerprint
from .pipeline import TopicResult, analyze_topic
from .retrieve import tokenize

#: LOTO 的唯一调参维度：选项对齐覆盖率门槛（过松会引入噪声证据，过严会漏召）
TUNING_GRID: dict[str, tuple[float, ...]] = {
    "min_option_coverage": (0.12, 0.18, 0.26),
}

#: 结论要素抽取：数值/时间、引号内短语、高 IDF 实词
RE_QUOTE_ELEMENT = re.compile(r"[「“\"]([^」”\"]{2,60})[」”\"]")
RE_NUM_ELEMENT = re.compile(
    r"\d+(?:\.\d+)?\s*(?:%|％|万|亿|人|名|元|美元|公里|千米|米|岁|次|架|枚|辆|吨|"
    r"平方米|平方公里|小时|分钟|时|分|日|月|年)?"
)
RE_PURE_DIGIT = re.compile(r"^\d+(?:\.\d+)?$")

#: 证据匹配第一层：同一文档内字符区间重叠度达到该比例即视为同一条证据
SPAN_OVERLAP_MIN = 0.5
#: 第二层：转载/微改写的同一事实——归一化引文全等或互相包含（较短一方长度下限）
QUOTE_CONTAIN_MIN = 30
#: 第三层：近似措辞（转载时改标题、改标点等），相似度下限
QUOTE_RATIO_MIN = 0.82
QUOTE_RATIO_LEN = 40
#: 每条结论最多抽取多少个高 IDF 实词要素
ELEMENT_TERM_TOPK = 10
#: 实词要素的语料文档频率下限：过滤“刻应/其时”这类跨词边界的伪二元组
ELEMENT_TERM_DF_MIN = 3


# ---------------------------------------------------------------------------
# 读取标注（仅评测阶段）
# ---------------------------------------------------------------------------


def _read_json(path: Path) -> object:
    with Path(path).open("r", encoding="utf-8") as handle:
        return json.load(handle)


def load_evidence_pool(topic_path: Path) -> dict[str, dict]:
    """读取 ``evidence_samples.json``：fact_id → 黄金证据（含字符区间）。"""
    path = Path(topic_path) / EVIDENCE_SAMPLES
    if not path.exists():
        return {}
    payload = _read_json(path)
    if isinstance(payload, dict):
        payload = payload.get("evidence", payload.get("facts", []))
    if not isinstance(payload, list):
        return {}
    pool: dict[str, dict] = {}
    for item in payload:
        if not isinstance(item, dict):
            continue
        fact_id = str(item.get("fact_id", "")).strip()
        if fact_id:
            pool[fact_id] = item
    return pool


def load_gold(topic_path: Path, pool: dict[str, dict]) -> list[dict]:
    """读取 ``conclusions.json``，把证据引用补上原文区间，供精确匹配。"""
    path = Path(topic_path) / CONCLUSIONS
    if not path.exists():
        return []
    payload = _read_json(path)
    if isinstance(payload, dict):
        payload = payload.get("conclusions", payload.get("questions", []))
    if not isinstance(payload, list):
        return []

    gold: list[dict] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        question = str(item.get("question", "")).strip()
        if not question:
            continue
        gold.append(
            {
                "question_id": str(item.get("question_id", "")),
                "question": question,
                "conclusion": str(item.get("conclusion", "")),
                "supporting": _enrich(item.get("supporting_facts"), pool),
                "conflicting": _enrich(item.get("conflicting_facts"), pool),
            }
        )
    return gold


def _enrich(facts: object, pool: dict[str, dict]) -> list[dict]:
    """给黄金证据补 doc_id / char_start / char_end / quote。"""
    if not isinstance(facts, list):
        return []
    enriched: list[dict] = []
    for fact in facts:
        if not isinstance(fact, dict):
            continue
        fact_id = str(fact.get("fact_id", "")).strip()
        source = pool.get(fact_id, {}) if fact_id else {}
        merged = dict(fact)
        for key in ("doc_id", "quote", "char_start", "char_end", "para_id"):
            if merged.get(key) in (None, "") and source.get(key) not in (None, ""):
                merged[key] = source[key]
        if fact_id or merged.get("quote"):
            enriched.append(merged)
    return enriched


# ---------------------------------------------------------------------------
# 证据匹配
# ---------------------------------------------------------------------------


def _span(fact: dict) -> tuple[int, int] | None:
    try:
        start = int(fact.get("char_start", -1))
        end = int(fact.get("char_end", -1))
    except (TypeError, ValueError):
        return None
    return (start, end) if start >= 0 and end > start else None


def _overlap_ratio(left: tuple[int, int], right: tuple[int, int]) -> float:
    start = max(left[0], right[0])
    end = min(left[1], right[1])
    if end <= start:
        return 0.0
    shorter = min(left[1] - left[0], right[1] - right[0])
    return (end - start) / max(1, shorter)


def match_gold(predicted: dict, gold_facts: list[dict]) -> set[str]:
    """返回预测证据命中的黄金 fact_id 集合。

    三级匹配，从严格到宽松：
    1. 同文档 + 字符区间重叠 ≥50%（首选，精确到段）；
    2. 归一化引文全等 / 互相包含（跨文档转载同一事实）；
    3. 归一化引文相似度 ≥0.82（转载时改标题、改标点的近似版本）。
    仍要求引文有足够长度，避免“已阅”“通报”这类短句误命中。
    """
    doc_id = str(predicted.get("doc_id", ""))
    pred_span = _span(predicted)
    pred_quote = normalize_for_fingerprint(str(predicted.get("quote", "")))
    matched: set[str] = set()
    for gold in gold_facts:
        fact_id = str(gold.get("fact_id", ""))
        same_doc = not doc_id or str(gold.get("doc_id", "")) in ("", doc_id)
        gold_span = _span(gold)
        if same_doc and pred_span and gold_span:
            if _overlap_ratio(pred_span, gold_span) >= SPAN_OVERLAP_MIN:
                matched.add(fact_id)
                continue
        gold_quote = normalize_for_fingerprint(str(gold.get("quote", "")))
        if not pred_quote or not gold_quote:
            continue
        shorter = min(len(pred_quote), len(gold_quote))
        if shorter >= QUOTE_CONTAIN_MIN and (
            pred_quote in gold_quote or gold_quote in pred_quote
        ):
            matched.add(fact_id)
            continue
        if shorter >= QUOTE_RATIO_LEN:
            ratio = SequenceMatcher(None, pred_quote, gold_quote, autojunk=False).ratio()
            if ratio >= QUOTE_RATIO_MIN:
                matched.add(fact_id)
    matched.discard("")
    return matched


# ---------------------------------------------------------------------------
# 结论要素覆盖
# ---------------------------------------------------------------------------


def conclusion_elements(text: str, bm25) -> dict[str, list[tuple[str, float]]]:
    """把结论拆成可核对的要素：数值/时间、引号短语、高 IDF 实词。

    实词只保留在本专题语料中出现 ≥``ELEMENT_TERM_DF_MIN`` 个段落的二元组，
    以过滤“刻应”“其时”这类跨词边界切出来的伪词。
    """
    numbers: list[tuple[str, float]] = []
    for match in RE_NUM_ELEMENT.finditer(text):
        value = match.group(0).strip()
        if value:
            numbers.append((value, 0.6 if RE_PURE_DIGIT.match(value) else 1.0))
    quotes: list[tuple[str, float]] = [
        (match.group(1).strip(), 1.5) for match in RE_QUOTE_ELEMENT.finditer(text)
    ]
    seen = {value for value, _ in numbers}
    terms: list[tuple[str, float]] = []
    for token in dict.fromkeys(tokenize(text)):
        if len(token) < 2 or token in seen or RE_PURE_DIGIT.match(token):
            continue
        if bm25.df.get(token, 0) < ELEMENT_TERM_DF_MIN:
            continue
        terms.append((token, float(bm25.idf(token))))
    terms.sort(key=lambda item: -item[1])

    def _dedupe(items: list[tuple[str, float]]) -> list[tuple[str, float]]:
        output: list[tuple[str, float]] = []
        for value, weight in items:
            if any(value == existing for existing, _ in output):
                continue
            output.append((value, weight))
        return output

    return {
        "numbers": _dedupe(numbers),
        "quotes": _dedupe(quotes),
        "terms": _dedupe(terms)[:ELEMENT_TERM_TOPK],
    }


def element_coverage(gold: str, predicted: str, bm25) -> dict:
    """计算黄金结论要素在预测结论中的加权覆盖率。"""
    elements = conclusion_elements(gold, bm25)
    predicted_tokens = set(tokenize(predicted))
    predicted_norm = normalize_for_fingerprint(predicted)
    hits: list[str] = []
    misses: list[str] = []
    total = 0.0
    hit_weight = 0.0
    for category in ("numbers", "quotes", "terms"):
        for value, weight in elements[category]:
            total += weight
            present = (
                normalize_for_fingerprint(value) in predicted_norm
                if category != "terms"
                else value in predicted_tokens
            )
            if present:
                hit_weight += weight
                hits.append(value)
            else:
                misses.append(value)
    coverage = hit_weight / total if total else 1.0
    return {
        "coverage": round(coverage, 4),
        "hits": hits,
        "misses": misses,
        "elements": sum(len(v) for v in elements.values()),
    }


# ---------------------------------------------------------------------------
# 单题 / 单专题评测
# ---------------------------------------------------------------------------


def _resolution_ok(output: dict) -> bool:
    resolution = output.get("conflict_resolution") or {}
    strategies = resolution.get("strategy") or []
    reason = str(resolution.get("reason", "")).strip()
    if not strategies or any(s not in STRATEGIES for s in strategies) or not reason:
        return False
    for fact in output.get("conflicting_facts", []) or []:
        if fact.get("resolution_type") not in STRATEGIES:
            return False
    return True


def evaluate_question(output: dict, gold: dict, bm25) -> dict:
    """对单个问题计算证据 P/R、冲突识别与结论要素覆盖。

    证据精确率/召回按**角色**分开算：结论所依赖的支持证据与少数意见
    是两种不同职责，混在一起会把“冲突识别是否命中”重复计入证据质量。
    """
    support_pred = list(output.get("supporting_facts") or [])
    conflict_pred = list(output.get("conflicting_facts") or [])
    gold_support = gold.get("supporting") or []
    gold_conflict = gold.get("conflicting") or []

    support_hits: set[str] = set()
    support_matched = 0
    for fact in support_pred:
        hits = match_gold(fact, gold_support)
        if hits:
            support_matched += 1
            support_hits |= hits

    conflict_hits: set[str] = set()
    conflict_matched = 0
    for fact in conflict_pred:
        hits = match_gold(fact, gold_conflict)
        if hits:
            conflict_matched += 1
            conflict_hits |= hits

    coverage = element_coverage(
        str(gold.get("conclusion", "")), str(output.get("conclusion", "")), bm25
    )
    predicted_total = len(support_pred)
    gold_total = len(gold_support)
    return {
        "question_id": output.get("question_id") or gold.get("question_id"),
        "question": gold.get("question"),
        "predicted_facts": predicted_total,
        "gold_facts": gold_total,
        "matched_predicted": support_matched,
        "matched_gold": len(support_hits),
        "evidence_precision": round(support_matched / predicted_total, 4)
        if predicted_total
        else 0.0,
        "evidence_recall": round(len(support_hits) / gold_total, 4) if gold_total else 1.0,
        "conflict_predicted": len(conflict_pred),
        "conflict_matched": conflict_matched,
        "conflict_gold": len(gold_conflict),
        "conflict_precision": round(conflict_matched / len(conflict_pred), 4)
        if conflict_pred
        else 0.0,
        "conflict_recall": round(len(conflict_hits) / len(gold_conflict), 4)
        if gold_conflict
        else 1.0,
        "has_gold_conflict": bool(gold_conflict),
        "conflict_detected": bool(conflict_hits),
        "conflict_hits": sorted(conflict_hits),
        "conclusion_element_coverage": coverage["coverage"],
        "element_hits": coverage["hits"],
        "element_misses": coverage["misses"],
        "element_total": coverage["elements"],
        "resolution_ok": _resolution_ok(output),
        "conclusion_nonempty": bool(str(output.get("conclusion", "")).strip()),
        "strategy": list((output.get("conflict_resolution") or {}).get("strategy") or []),
    }


def _mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def _aggregate(records: list[dict]) -> dict:
    """把逐题指标聚合成专题级指标（P/R 用微平均，覆盖率用宏平均）。"""
    predicted = sum(r["predicted_facts"] for r in records)
    matched_predicted = sum(r["matched_predicted"] for r in records)
    gold = sum(r["gold_facts"] for r in records)
    matched_gold = sum(r["matched_gold"] for r in records)
    conflict_predicted = sum(r["conflict_predicted"] for r in records)
    conflict_matched = sum(r["conflict_matched"] for r in records)
    conflict_gold = sum(r["conflict_gold"] for r in records)
    precision = matched_predicted / predicted if predicted else 0.0
    recall = matched_gold / gold if gold else 1.0
    f1 = (
        2 * precision * recall / (precision + recall)
        if precision + recall
        else 0.0
    )
    conflict_questions = [r for r in records if r["has_gold_conflict"]]
    return {
        "questions": len(records),
        "predicted_facts": predicted,
        "gold_facts": gold,
        "matched_predicted": matched_predicted,
        "matched_gold": matched_gold,
        "evidence_precision": round(precision, 4),
        "evidence_recall": round(recall, 4),
        "evidence_f1": round(f1, 4),
        "conflict_predicted": conflict_predicted,
        "conflict_matched": conflict_matched,
        "conflict_gold": conflict_gold,
        "conflict_precision": round(conflict_matched / conflict_predicted, 4)
        if conflict_predicted
        else 0.0,
        "conflict_recall": round(conflict_matched / conflict_gold, 4)
        if conflict_gold
        else 1.0,
        "conflict_questions": len(conflict_questions),
        "conflict_identified": sum(1 for r in conflict_questions if r["conflict_detected"]),
        "conflict_identification_rate": round(
            _mean([1.0 if r["conflict_detected"] else 0.0 for r in conflict_questions]), 4
        ),
        "conclusion_element_coverage": round(
            _mean([r["conclusion_element_coverage"] for r in records]), 4
        ),
        "resolution_coverage": round(
            _mean([1.0 if r["resolution_ok"] else 0.0 for r in records]), 4
        ),
        "conclusion_nonempty_rate": round(
            _mean([1.0 if r["conclusion_nonempty"] else 0.0 for r in records]), 4
        ),
    }


def evaluate_topic(
    result: TopicResult, topic_path: Path, params: Params | None = None
) -> dict:
    """评测一个已分析完成的专题（gold 只在此处读取）。"""
    params = params or Params()
    pool = load_evidence_pool(topic_path)
    gold = load_gold(topic_path, pool)
    gold_map = {item["question_id"]: item for item in gold}
    bm25 = result.index.para_bm25
    records: list[dict] = []
    for output in result.questions:
        question_id = str(output.get("question_id", ""))
        reference = gold_map.get(question_id) or {
            "question_id": question_id,
            "question": output.get("question", ""),
            "conclusion": "",
            "supporting": [],
            "conflicting": [],
        }
        records.append(evaluate_question(output, reference, bm25))
    metrics = _aggregate(records)
    metrics["anchor_success_rate"] = result.self_check.get("anchor_success_rate", 1.0)
    metrics["dual_side"] = result.self_check.get("dual_side", 0)
    metrics["self_check"] = dict(result.self_check)
    return {
        "topic": result.topic,
        "stats": dict(result.stats),
        "metrics": metrics,
        "questions": records,
    }


# ---------------------------------------------------------------------------
# 留一专题轮换
# ---------------------------------------------------------------------------


def _score_for_selection(metrics: dict) -> float:
    """调参目标：证据 F1 为主，冲突识别率作次级信号。"""
    return metrics.get("evidence_f1", 0.0) + 0.25 * metrics.get(
        "conflict_identification_rate", 0.0
    )


def _with_value(params: Params, name: str, value: float) -> Params:
    return params.with_overrides({name: value})


def leave_one_topic_out(
    root: Path,
    params: Params | None = None,
    grid: dict[str, tuple[float, ...]] | None = None,
    progress: bool = False,
) -> dict:
    """留一专题轮换评测：训练专题选阈值，测试专题只看最终指标。"""
    params = params or Params()
    grid = grid or TUNING_GRID
    topics = list_topics(Path(root))
    if not topics:
        raise ValueError(f"未找到可用专题：{root}")

    # 每个候选阈值只跑一次全量分析，避免轮换时重复计算
    analyzed: dict[float, dict[str, TopicResult]] = {}
    values = grid.get("min_option_coverage") or (params.min_option_coverage,)
    for candidate in values:
        candidate_params = _with_value(params, "min_option_coverage", candidate)
        analyzed[candidate] = {}
        for topic_path in topics:
            if progress:
                print(
                    f"[loto] min_option_coverage={candidate:.2f} · {topic_path.name}",
                    flush=True,
                )
            analyzed[candidate][topic_path.name] = analyze_topic(
                topic_path, candidate_params
            )

    # 缓存各专题在各阈值下的评测结果，训练折直接复用
    evaluated: dict[float, dict[str, dict]] = {}
    for candidate in values:
        evaluated[candidate] = {}
        for topic_path in topics:
            evaluated[candidate][topic_path.name] = evaluate_topic(
                analyzed[candidate][topic_path.name], topic_path, params
            )

    folds: list[dict] = []
    for topic_path in topics:
        held_out = topic_path.name
        training = [t.name for t in topics if t.name != held_out]
        best_value = max(
            values,
            key=lambda candidate: _mean(
                [
                    _score_for_selection(evaluated[candidate][name]["metrics"])
                    for name in training
                ]
            ),
        )
        fold = evaluated[best_value][held_out]
        folds.append(
            {
                "held_out": held_out,
                "training_topics": training,
                "selected_params": {"min_option_coverage": best_value},
                "metrics": dict(fold["metrics"]),
                "questions": list(fold["questions"]),
            }
        )

    all_records = [record for fold in folds for record in fold["questions"]]
    overall = _aggregate(all_records)
    overall["anchor_success_rate"] = round(
        _mean([fold["metrics"].get("anchor_success_rate", 1.0) for fold in folds]), 4
    )
    overall["dual_side"] = sum(fold["metrics"].get("dual_side", 0) for fold in folds)
    overall["topics"] = len(folds)

    report = {
        "pipeline_version": PIPELINE_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "mode": "leave_one_topic_out",
        "topics_root": str(Path(root)),
        "tuning_grid": {key: list(selection) for key, selection in grid.items()},
        "folds": folds,
        "overall": overall,
        "acceptance": acceptance_check(overall),
        "notes": [
            "留一专题：每折用其余专题选择 min_option_coverage，留出专题的标注不进入其推理。",
            "管线为规则模型、无可训练权重，因此 LOTO 检验的是阈值跨专题稳健性，不代表统计学习泛化。",
            "证据命中口径：同文档且字符区间重叠≥50%，或引文互相包含；同簇转载按事实计。",
            "结论要素覆盖：黄金结论中的数值/时间、引号短语、高 IDF 实词的加权命中率。",
            "评测阶段才读取 conclusions.json 与 evidence_samples.json 的标注字段。",
        ],
    }
    return report


# ---------------------------------------------------------------------------
# 验收与落盘
# ---------------------------------------------------------------------------


def acceptance_check(overall: dict) -> dict:
    """按 ``config.ACCEPTANCE`` 逐项判定：结构性硬门槛 + 质量回归护栏。"""
    items = [
        {
            "name": "anchor_success_rate",
            "value": overall.get("anchor_success_rate", 0.0),
            "threshold": ACCEPTANCE["anchor_success_rate_min"],
            "passed": overall.get("anchor_success_rate", 0.0)
            >= ACCEPTANCE["anchor_success_rate_min"],
        },
        {
            "name": "dual_side_facts",
            "value": overall.get("dual_side", 0),
            "threshold": ACCEPTANCE["dual_side_facts_max"],
            "passed": overall.get("dual_side", 0) <= ACCEPTANCE["dual_side_facts_max"],
        },
        {
            "name": "evidence_precision",
            "value": overall.get("evidence_precision", 0.0),
            "threshold": ACCEPTANCE["evidence_precision_min"],
            "passed": overall.get("evidence_precision", 0.0)
            >= ACCEPTANCE["evidence_precision_min"],
        },
        {
            "name": "conflict_resolution_coverage",
            "value": overall.get("resolution_coverage", 0.0),
            "threshold": ACCEPTANCE["conflict_resolution_coverage_min"],
            "passed": overall.get("resolution_coverage", 0.0)
            >= ACCEPTANCE["conflict_resolution_coverage_min"],
        },
        {
            "name": "conclusion_element_coverage",
            "value": overall.get("conclusion_element_coverage", 0.0),
            "threshold": ACCEPTANCE["conclusion_element_coverage_min"],
            "passed": overall.get("conclusion_element_coverage", 0.0)
            >= ACCEPTANCE["conclusion_element_coverage_min"],
        },
        {
            "name": "evidence_f1",
            "value": overall.get("evidence_f1", 0.0),
            "threshold": ACCEPTANCE["evidence_f1_min"],
            "passed": overall.get("evidence_f1", 0.0) >= ACCEPTANCE["evidence_f1_min"],
        },
        {
            "name": "conflict_identification_rate",
            "value": overall.get("conflict_identification_rate", 0.0),
            "threshold": ACCEPTANCE["conflict_identification_rate_min"],
            "passed": overall.get("conflict_identification_rate", 0.0)
            >= ACCEPTANCE["conflict_identification_rate_min"],
        },
    ]
    return {"passed": all(item["passed"] for item in items), "items": items}


def write_report(report: dict, path: Path) -> Path:
    """写出 ``eval_report.json``。"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def evaluate_all(root: Path, params: Params | None = None, progress: bool = False) -> dict:
    """不做轮换的单遍评测（用于快速回归；指标口径与 LOTO 完全一致）。"""
    params = params or Params()
    topics = list_topics(Path(root))
    folds: list[dict] = []
    for topic_path in topics:
        if progress:
            print(f"[eval] {topic_path.name}", flush=True)
        result = analyze_topic(topic_path, params)
        fold = evaluate_topic(result, topic_path, params)
        folds.append(
            {
                "held_out": topic_path.name,
                "training_topics": [],
                "selected_params": {"min_option_coverage": params.min_option_coverage},
                "metrics": dict(fold["metrics"]),
                "questions": list(fold["questions"]),
            }
        )
    all_records = [record for fold in folds for record in fold["questions"]]
    overall = _aggregate(all_records)
    overall["anchor_success_rate"] = round(
        _mean([fold["metrics"].get("anchor_success_rate", 1.0) for fold in folds]), 4
    )
    overall["dual_side"] = sum(fold["metrics"].get("dual_side", 0) for fold in folds)
    overall["topics"] = len(folds)
    return {
        "pipeline_version": PIPELINE_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "mode": "single_pass",
        "topics_root": str(Path(root)),
        "folds": folds,
        "overall": overall,
        "acceptance": acceptance_check(overall),
        "notes": [
            "单遍评测：全部专题使用同一套默认参数，不做留一调参。",
            "证据命中口径：同文档且字符区间重叠≥50%，或引文互相包含。",
        ],
    }


__all__ = [
    "TUNING_GRID",
    "load_evidence_pool",
    "load_gold",
    "match_gold",
    "conclusion_elements",
    "element_coverage",
    "evaluate_question",
    "evaluate_topic",
    "leave_one_topic_out",
    "evaluate_all",
    "acceptance_check",
    "write_report",
]
