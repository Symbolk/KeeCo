"""F-05 立场判定 + F-06 冲突消解 + F-07 结论生成 + F-09 依赖 DAG。

本模块是整个管线的“研判大脑”，但在无大模型环境下采用**可解释规则**：

1. 问题解析：把“A 还是 B / 以哪方为准”拆成两个选项，识别定义型、是非型问题；
2. 论元对齐：用 IDF 加权的词项覆盖率衡量每条段落证据与每个选项的贴近程度；
3. 立场判定：按覆盖率差值给出 full_support / partial_support / neutral；
4. 加权投票：来源可信度 × 时效 × 论元完整度 × 官方信号 × 簇级去重；
5. 冲突消解：显式选择 Source_Priority / Credibility / Most_Recent /
   Majority_Vote / Other 中的一种或多种，保留少数意见并给出中文理由；
6. 结论生成：模板化但**只复述证据 fact_des**，每个断言都绑定 fact_id；
7. 依赖 DAG：事实认定 + 冲突评估 两个子结论 → 顶层结论，检测自依赖与环。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime

from .config import (
    CONTRAST_WORDS,
    DEFINITION_CUE_WORDS,
    EVALUATIVE_LEXICON,
    NEGATION_WORDS,
    OFFICIAL_WORDS,
    ONSET_CONSEQUENCE_WORDS,
    ONSET_MECHANISM_WORDS,
    QUESTION_FRAMES,
    STRATEGY_CREDIBILITY,
    STRATEGY_MAJORITY,
    STRATEGY_OTHER,
    STRATEGY_PRIORITY,
    STRATEGY_RECENT,
    VERDICT_FULL,
    VERDICT_NEUTRAL,
    VERDICT_PARTIAL,
    VERIFICATION_WORDS,
    Params,
)
from .corpus import TopicCorpus, parse_time
from .extract import Fact, dedupe_facts
from .retrieve import HybridIndex, option_anchor_terms, option_terms, tokenize


# ---------------------------------------------------------------------------
# 问题解析
# ---------------------------------------------------------------------------


@dataclass
class QuestionSpec:
    question: str
    options: list[str] = field(default_factory=list)
    kind: str = "open"          # choice / open
    definition: bool = False    # 问“原意/指什么”
    yesno: bool = False         # 问“是否/能否”
    attribution: bool = False   # 问“哪一方”
    terms: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "question": self.question,
            "options": list(self.options),
            "kind": self.kind,
            "definition": self.definition,
            "yesno": self.yesno,
            "attribution": self.attribution,
        }


RE_DEFINITION = re.compile(r"原意|指什么|意思是什么|是什么意思|指的是|所谓.*指")
RE_YESNO = re.compile(r"是否|能否|是不是|会不会|有没有")
RE_ATTRIBUTION = re.compile(r"哪一方|哪方|哪一说法|哪种说法|哪一口径|哪一个成立|何者成立|谁的说法")
RE_TEMPORAL_START = re.compile(r"起始|开始|发生时刻|爆发时刻|启动时刻|具体时间")
OBSERVATION_WORDS: tuple[str, ...] = ("监控", "记录", "监测", "日志", "时间戳", "航拍", "画面", "原始数据")
RETROSPECTIVE_WORDS: tuple[str, ...] = ("通稿", "通报", "新闻发布", "事后", "回顾", "报道")
RE_PREFIX = re.compile(
    r"^(?:这笔|该笔|该|此|上述|上述的|本案的|本次|应|应以|应该以|以|是|应认定为|认定为|定性为|视为|判断为|如|与|和)"
)
RE_SIDE_SUFFIX = re.compile(r"(?:为准|的说法|一方说法|口径|？|\?|。)$")
RE_TIME_SLOT = re.compile(
    r"^\d{4}年\d{1,2}月\d{1,2}日$|^\d{1,2}月\d{1,2}日$|^\d{1,2}(?:时|点)\d{1,2}分?$"
)
RE_NUMBER_SLOT = re.compile(
    r"^\d+(?:\.\d+)?"
    r"(?:%|％|万|亿|人|名|元|美元|公里|千米|米|岁|次|架|枚|辆|吨|平方米|平方公里|小时|分钟)?$"
)

#: 论元槽位在总分中的相对权重：时间/数值是“只能开这把锁”的硬锚点
SLOT_WEIGHTS = {"时间": 0.30, "数值": 0.30, "主体": 0.25, "内容": 0.15}
#: 主体槽命中多少个高区分度词即算“主体对齐”
ENTITY_HIT_TOP = 3


def _clean_option(text: str) -> str:
    option = text.strip()
    for _ in range(3):
        option = RE_PREFIX.sub("", option).strip()
        option = RE_SIDE_SUFFIX.sub("", option).strip()
    option = re.sub(r"^(?:所称|所谓)", "", option).strip()
    option = option.strip("，,；;：: 　")

    # 选项里混入问题框架时，只保留真正的判断对象：
    # “AI171空难死亡人数应以机上241人…” → “机上241人…”
    # “王虹本人对北大的评价是正面” → “正面”
    if len(option) > 10 and "以" in option:
        head, _, tail = option.rpartition("以")
        if tail and 2 <= len(tail) <= 40 and re.search(
            r"应|需|须|为准|统计|认定|口径|时刻|时间|人数|金额|是否", head
        ):
            option = tail.strip("，,；;：: 　")
    if len(option) > 10 and "是" in option:
        head, _, tail = option.rpartition("是")
        if tail and 2 <= len(tail) <= 20 and re.search(
            r"评价|判断|态度|观点|说法|口径|是否|属于", head
        ):
            option = tail.strip("，,；;：: 　")
    return option[:60]


def _split_alternatives(question: str) -> list[str]:
    """从问句中拆出两个候选口径。"""
    text = question.strip().rstrip("？?。 ")
    options: list[str] = []

    # 形态 1：以 A 为准，还是以 B 为准
    match = re.search(
        r"以(.+?)为准[，,；;]?\s*还是\s*(?:以)?(.+?)(?:为准)?$", text
    )
    if match:
        return [_clean_option(match.group(1)), _clean_option(match.group(2))]

    # 形态 2：A 还是 B（取最后一个“还是”，避免“还是以”干扰）
    index = text.rfind("还是")
    if index > 0:
        left_parts = [c for c in re.split(r"[，,；;：:]", text[:index]) if c.strip()]
        left = left_parts[-1] if left_parts else ""
        right = text[index + 2 :]
        right = re.split(r"[，,]\s*(?:以哪方|哪方|哪一方|以哪一方)", right)[0]
        left = _clean_option(left)
        right = _clean_option(right)
        if left and right and left != right:
            return [left, right]

    # 形态 3：A，B，哪一方有可核查证据支持
    if RE_ATTRIBUTION.search(text):
        clauses = [c.strip() for c in re.split(r"[，,；;]", text) if c.strip()]
        clauses = [c for c in clauses if not RE_ATTRIBUTION.search(c)]
        if len(clauses) >= 2:
            return [_clean_option(clauses[-2]), _clean_option(clauses[-1])]

    # 形态 4：是 A / B ？
    if "/" in text:
        tail = text.split("？")[-1] if "？" in text else text
        pieces = [p for p in re.split(r"[/／]", tail) if p.strip()]
        if len(pieces) >= 2:
            return [_clean_option(pieces[0]), _clean_option(pieces[-1])]

    return []


def parse_question(question: str) -> QuestionSpec:
    """解析问题类型与候选口径；解析失败退化为开放型问题。"""
    spec = QuestionSpec(question=question)
    spec.definition = bool(RE_DEFINITION.search(question))
    spec.yesno = bool(RE_YESNO.search(question))
    spec.attribution = bool(RE_ATTRIBUTION.search(question))
    options = _split_alternatives(question)
    # 去除空选项与高度重复项
    cleaned: list[str] = []
    for option in options:
        option = option.strip()
        if not option or len(option) < 1:
            continue
        if any(option == existing for existing in cleaned):
            continue
        cleaned.append(option)
    spec.options = cleaned[:2]
    if len(spec.options) < 2:
        spec.options = []
    spec.kind = "choice" if spec.options and not spec.definition else "open"
    focus = question
    for frame in QUESTION_FRAMES:
        focus = focus.replace(frame, " ")
    spec.terms = list(dict.fromkeys(tokenize(focus) or tokenize(question)))
    return spec


# ---------------------------------------------------------------------------
# 证据打分与立场
# ---------------------------------------------------------------------------


def _contains_any(text: str, words: tuple[str, ...]) -> int:
    return sum(1 for word in words if word in text)


def _recency_factor(publish_time: str, reference: datetime | None) -> float:
    stamp = parse_time(publish_time)
    if stamp is None or reference is None:
        return 0.5
    try:
        days = abs((reference - stamp).total_seconds()) / 86400.0
    except (TypeError, ValueError):
        return 0.5
    # 30 天内接近 1，越久越趋近 0.3
    return 0.3 + 0.7 * (1.0 / (1.0 + days / 180.0))


def _weight(fact: Fact, relevance: float, reference: datetime | None, params: Params) -> float:
    credibility = 0.5 + fact.credibility
    recency = 1.0 + params.recency_weight * _recency_factor(fact.publish_time, reference)
    completeness = 1.0 + params.completeness_weight * (len(fact.argument) / 6.0)
    official = 1.0 + 0.15 * min(3, _contains_any(fact.quote + fact.title, OFFICIAL_WORDS))
    return (0.35 + 0.65 * relevance) * credibility * recency * completeness * official


def _option_prior(spec: QuestionSpec) -> list[float]:
    """问题类型先验：物理起始时刻更接近原始观测记录，而非事后通稿。"""
    prior = [0.0 for _ in spec.options]
    temporal = bool(RE_TEMPORAL_START.search(spec.question))
    for index, option in enumerate(spec.options):
        if temporal:
            if any(word in option for word in OBSERVATION_WORDS):
                prior[index] += 0.12
            if any(word in option for word in RETROSPECTIVE_WORDS):
                prior[index] -= 0.06
    return prior


def _option_terms_expanded(option: str) -> list[str]:
    """选项词项 + 评价性同义词组（原文通常不会复述“正面/负面”这类判断词）。"""
    terms = option_terms(option)
    for key, group in EVALUATIVE_LEXICON.items():
        if option == key or (len(option) <= 8 and option.endswith(key)):
            terms.extend(group)
    return list(dict.fromkeys(terms))


def retrieval_terms(spec: QuestionSpec) -> list[str]:
    """检索阶段的问题外补充词项：评价同义词 + 时间/编号硬锚点。

    只补充问题文本里**没有**的词：选项内容词本来就在问句中，重复注入会
    让高频词盖过真正的区分词。原文通常不会复述“正面/负面”这类判断词，
    因此同义词组必须额外注入才能召回真正表态的段落。
    """
    base = set(tokenize(spec.question))
    terms: list[str] = []
    for option in spec.options:
        for term in _option_terms_expanded(option):
            if term not in base:
                terms.append(term)
        terms.extend(option_anchor_terms(option))
    return list(dict.fromkeys(terms))


def _question_focus_factor(
    spec: QuestionSpec, quote: str, relevance: float, focus_terms: list[str]
) -> float:
    """按问题意图调整证据权重。

    * 起始时刻类问题：物理发生信号优先，后果通报降权；
    * 查证型问题（是否/能否……）：直接回答“尚未认定/无法证实”的证据更相关；
    * 定义型问题（原意指什么）：含被定义词且带解释/原话线索的段落优先。

    仅在证据与问题已有基本相关度时启用，避免“不会/无法”等词在无关段落上误触发。
    """
    if relevance < 0.06:
        return 1.0
    factor = 1.0
    if RE_TEMPORAL_START.search(spec.question):
        mechanism = _contains_any(quote, ONSET_MECHANISM_WORDS)
        consequence = _contains_any(quote, ONSET_CONSEQUENCE_WORDS)
        if mechanism and not consequence:
            factor *= 1.15
        elif consequence and not mechanism:
            factor *= 0.75
    if RE_YESNO.search(spec.question) and _contains_any(quote, VERIFICATION_WORDS):
        factor *= 1.35
        if _contains_any(quote, ("官方", "调查", "报告", "公告", "通报", "声明", "法院", "检察院")):
            factor *= 1.25
    if spec.definition and focus_terms:
        if any(term in quote for term in focus_terms):
            factor *= 1.35
            if _contains_any(quote, DEFINITION_CUE_WORDS):
                factor *= 1.15
        else:
            factor *= 0.8
    return factor


def _question_slots(spec: QuestionSpec, index: HybridIndex) -> dict[str, list[str]]:
    """把问题拆成四类论元槽位：时间 / 数值 / 主体 / 内容。

    * 时间、数值是硬锚点：问题问 ``241人``、``10时52分``，证据里必须
      出现同样的数字/时刻才算正面回答；
    * 主体取低文档频率词项（专名、编号、特有概念），代表“这条证据
      说的到底是不是这件事”；
    * 内容为剩余中频词，仍按 IDF 加权覆盖计分，避免长句堆词得分虚高。
    """
    times: list[str] = []
    numbers: list[str] = []
    entities: list[str] = []
    content: list[str] = []
    df_limit = max(8.0, index.para_bm25.size * 0.01)
    for term in spec.terms:
        if RE_TIME_SLOT.match(term):
            times.append(term)
        elif RE_NUMBER_SLOT.match(term):
            numbers.append(term)
        elif len(term) >= 2 and index.para_bm25.df.get(term, 0) <= df_limit:
            entities.append(term)
        else:
            content.append(term)
    return {"时间": times, "数值": numbers, "主体": entities[:6], "内容": content}


def _slot_score(fact: Fact, slots: dict[str, list[str]], index: HybridIndex) -> float:
    """按论元槽位命中计分（0~1）。

    与“整句 IDF 加权词面覆盖”相比，槽位计分给可核对锚点固定配额：
    即使段落复述了大量中频主题词，只要没有命中问题里的时间/数值/
    专名，也拿不到高分；反之，短句只要把关键锚点说全就能得高分。
    槽内仍按 IDF 加权，保证稀有日期/编号的命中比常见词命中更有信息量。
    """
    text = fact.quote + " " + fact.title
    tokens = set(tokenize(fact.quote))
    argument = " ".join(value for value in (fact.argument or {}).values() if value)
    total = 0.0
    hit = 0.0
    for name, terms in slots.items():
        if not terms:
            continue
        idf_pairs = [(term, index.para_bm25.idf(term)) for term in terms]
        if name == "主体":
            # 主体槽取“最有区分度的 3 个词命中即算对齐”：长问题的主体词可能
            # 有 6 个，但原文很少全部复述，按全量覆盖率归一化会误伤改写段落。
            idf_pairs.sort(key=lambda item: -item[1])
            idf_pairs = idf_pairs[:ENTITY_HIT_TOP]
        idf_total = sum(weight for _, weight in idf_pairs)
        if idf_total <= 0:
            continue
        idf_hit = sum(
            weight
            for term, weight in idf_pairs
            if (term in tokens if name == "内容" else (term in text or term in argument))
        )
        total += SLOT_WEIGHTS[name]
        hit += SLOT_WEIGHTS[name] * (idf_hit / idf_total)
    return hit / total if total else 0.0


def score_facts(
    facts: list[Fact],
    spec: QuestionSpec,
    index: HybridIndex,
    reference: datetime | None,
    params: Params,
) -> None:
    """为每条事实计算相关度、选项覆盖率、立场与权重（原地修改）。"""
    option_terms_list = [_option_terms_expanded(option) for option in spec.options]
    anchor_terms = [option_anchor_terms(option) for option in spec.options]
    prior = _option_prior(spec)
    # 定义型问题的“被定义词”：完整日期/英文术语等长 token
    focus_terms = [
        term for term in spec.terms if len(term) >= 4 or re.fullmatch(r"[a-z]{4,}", term)
    ][:4]
    position = {p.para_id: i for i, p in enumerate(index.paragraphs)}
    slots = _question_slots(spec, index)
    has_slots = any(slots[name] for name in ("时间", "数值", "主体"))
    for fact in facts:
        idx = position.get(fact.para_id)
        if idx is None:
            continue
        base = (
            fact.span_relevance
            if fact.span_relevance > 0
            else index.para_bm25.coverage(spec.terms, idx)
        )
        relevance = base
        fact.relevance = relevance
        slot = _slot_score(fact, slots, index) if has_slots and params.slot_weight > 0 else 0.0
        coverages: list[float] = []
        for option_index, terms in enumerate(option_terms_list):
            coverage = index.para_bm25.coverage(terms, idx)
            anchors = anchor_terms[option_index] if option_index < len(anchor_terms) else []
            if anchors:
                hits = sum(1 for anchor in anchors if anchor in fact.quote)
                if hits == 0:
                    # 选项含明确时间/数值而段落一个都没命中：视为伪对齐
                    coverage *= 0.15
                else:
                    coverage = min(1.2, coverage + 0.08 * hits)
            coverages.append(coverage)
        if prior:
            coverages = [
                max(0.0, min(1.2, coverage + prior[i]))
                for i, coverage in enumerate(coverages)
            ]
        best = max(coverages) if coverages else 0.0
        if spec.kind == "choice" and coverages:
            # 二元问题必须“既相关又对齐”：只靠评价性同义词命中、却与问题
            # 主题无关的段落（例如谈别人的“高度评价”）不得拿高分。
            combined = relevance * (0.30 + 0.70 * min(1.0, best))
        else:
            combined = max(relevance, best)
        fact.score = _weight(fact, combined, reference, params)
        # 论元槽位加成只作用于最终选择分数：词面相关度仍决定立场与阈值，
        # 避免“换单位/改写”导致证据跳出 stance 判定区间。
        fact.score *= 1.0 + params.slot_weight * slot
        fact.score *= _question_focus_factor(spec, fact.quote, relevance, focus_terms)
        if spec.kind == "choice" and len(coverages) == 2:
            first, second = coverages
            total = first + second + 1e-6
            margin = abs(first - second) / total
            if max(first, second) < params.min_option_coverage:
                fact.side = "A" if first >= second else "B"
                fact.stance = "neutral"
                fact.verdict_label = VERDICT_NEUTRAL
            else:
                fact.side = "A" if first >= second else "B"
                strong = max(first, second)
                if margin >= 0.15 and strong >= 0.35 and not _contains_any(
                    fact.quote, NEGATION_WORDS
                ):
                    fact.stance = "support"
                    fact.verdict_label = VERDICT_FULL
                else:
                    fact.stance = "partial"
                    fact.verdict_label = VERDICT_PARTIAL
        else:
            if relevance >= 0.22:
                fact.stance = "support"
                fact.verdict_label = VERDICT_FULL
            elif relevance >= 0.10:
                fact.stance = "partial"
                fact.verdict_label = VERDICT_PARTIAL
            else:
                fact.stance = "neutral"
                fact.verdict_label = VERDICT_NEUTRAL


def _cluster_diverse(facts: list[Fact], params: Params, limit: int) -> list[Fact]:
    """簇内限量采样：同一转载簇最多取 ``max_per_cluster`` 条。"""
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


def _side_score(facts: list[Fact], params: Params) -> dict:
    """按簇去重后的加权票数与来源画像。"""
    if not facts:
        return {
            "weight": 0.0,
            "clusters": 0,
            "avg_credibility": 0.0,
            "argument_completeness": 0.0,
            "newest": None,
            "count": 0,
        }
    per_cluster: dict[str, Fact] = {}
    for fact in facts:
        current = per_cluster.get(fact.cluster_id)
        if current is None or fact.score > current.score:
            per_cluster[fact.cluster_id] = fact
    weights = []
    for rank, fact in enumerate(sorted(per_cluster.values(), key=lambda f: -f.score)):
        penalty = params.cluster_penalty ** rank
        weights.append(fact.score * penalty)
    clusters = len(per_cluster)
    total = sum(weights) * (1.0 + 0.08 * (clusters - 1))
    if clusters >= 2:
        total += 0.35  # 独立来源交叉印证加成
    avg_cred = sum(f.credibility for f in per_cluster.values()) / clusters
    completeness = sum(len(f.argument) for f in per_cluster.values()) / clusters / 6.0
    newest = max(
        (parse_time(f.publish_time) for f in per_cluster.values() if parse_time(f.publish_time)),
        default=None,
    )
    return {
        "weight": total,
        "clusters": clusters,
        "avg_credibility": avg_cred,
        "argument_completeness": completeness,
        "newest": newest,
        "count": len(facts),
    }


# ---------------------------------------------------------------------------
# 冲突消解
# ---------------------------------------------------------------------------


@dataclass
class Resolution:
    strategies: list[str]
    winner: str
    minority: list[str]
    reason: str
    scores: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "strategy": list(self.strategies),
            "winner": self.winner,
            "minority_facts": list(self.minority),
            "reason": self.reason,
            "scores": dict(self.scores),
        }


def resolve_conflict(
    spec: QuestionSpec,
    side_a: list[Fact],
    side_b: list[Fact],
    params: Params,
) -> tuple[str, Resolution]:
    """对两个口径做加权裁决，返回胜方（A/B）与可读的消解记录。"""
    stats_a = _side_score(side_a, params)
    stats_b = _side_score(side_b, params)
    winner = "A" if stats_a["weight"] >= stats_b["weight"] else "B"
    win, lose = (stats_a, stats_b) if winner == "A" else (stats_b, stats_a)
    strategies: list[str] = []
    reasons: list[str] = []

    if win["avg_credibility"] - lose["avg_credibility"] >= 0.04:
        strategies.append(STRATEGY_PRIORITY)
        reasons.append(
            f"胜方平均来源可信度 {win['avg_credibility']:.2f} 高于对方 {lose['avg_credibility']:.2f}"
        )
    if win["clusters"] - lose["clusters"] >= 1 and win["clusters"] >= 2:
        strategies.append(STRATEGY_MAJORITY)
        reasons.append(
            f"胜方覆盖 {win['clusters']} 个独立来源簇，多于对方的 {lose['clusters']} 个"
        )
    if win["argument_completeness"] - lose["argument_completeness"] >= 0.08:
        strategies.append(STRATEGY_CREDIBILITY)
        reasons.append("胜方论元（时间/地点/主体/数值）更完整且内部一致")
    if win["newest"] and lose["newest"]:
        delta = (win["newest"] - lose["newest"]).total_seconds() / 86400.0
        if delta >= 3:
            strategies.append(STRATEGY_RECENT)
            reasons.append(f"胜方最新证据比对方晚 {int(delta)} 天，属后续更正或补充")
    if win["clusters"] >= 2 and lose["clusters"] <= 1:
        strategies.append(STRATEGY_OTHER)
        reasons.append("胜方有多个独立来源交叉印证，对方仅单一来源")
    if not strategies:
        strategies.append(STRATEGY_OTHER)
        reasons.append("两侧证据量级接近，按论元具体度与来源独立性的综合权衡取舍")

    # 策略按统一枚举顺序稳定输出，主策略即列表首项
    order = params_strategies()
    strategies = [s for s in order if s in set(strategies)] or [STRATEGY_OTHER]

    winner_facts = side_a if winner == "A" else side_b
    loser_facts = side_b if winner == "A" else side_a
    minority = [f.fact_id for f in loser_facts if f.fact_id]
    winner_id = winner_facts[0].fact_id if winner_facts else ""
    reason = "；".join(reasons)
    if spec.options:
        reason = f"采「{_short(spec.options[0 if winner == 'A' else 1])}」口径：{reason}"
    return winner, Resolution(
        strategies=strategies,
        winner=winner_id,
        minority=minority,
        reason=reason,
        scores={
            "A": {k: (v.isoformat() if isinstance(v, datetime) else round(v, 4) if isinstance(v, float) else v) for k, v in stats_a.items()},
            "B": {k: (v.isoformat() if isinstance(v, datetime) else round(v, 4) if isinstance(v, float) else v) for k, v in stats_b.items()},
        },
    )


def params_strategies() -> tuple[str, ...]:
    from .config import STRATEGIES

    return STRATEGIES


def _short(text: str, limit: int = 32) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


# ---------------------------------------------------------------------------
# 结论与依赖 DAG
# ---------------------------------------------------------------------------


def _join_descriptions(facts: list[Fact], limit: int) -> str:
    parts: list[str] = []
    for fact in facts[:limit]:
        description = fact.fact_des.strip("。；; ")
        if description and description not in parts:
            parts.append(description)
    return "；".join(parts)


def build_conclusion(
    spec: QuestionSpec,
    winner: str,
    supporting: list[Fact],
    conflicting: list[Fact],
    resolution: Resolution,
    params: Params,
) -> tuple[str, list[dict]]:
    """模板化结论 + 断言→事实映射。只复述 fact_des，不生成新事实。"""
    if not supporting:
        text = "现有材料未检索到可逐字回溯的直接证据，暂不对该问题给出确定性结论。"
        return text, []

    lead = supporting[0]
    support_text = _join_descriptions(supporting, params.conclusion_max_facts)
    maps: list[dict] = []
    for fact in supporting[: params.conclusion_max_facts]:
        maps.append({"assertion": fact.fact_des, "fact_ids": [fact.fact_id]})

    cluster_count = len({f.cluster_id for f in supporting})
    if spec.kind == "choice" and len(spec.options) == 2:
        win_option = spec.options[0 if winner == "A" else 1]
        lose_option = spec.options[1 if winner == "A" else 0]
        conclusion = (
            f"综合{cluster_count}个独立来源的{len(supporting)}条逐字证据，"
            f"该问题应采「{_short(win_option, 36)}」口径：{support_text}。"
        )
        if conflicting:
            conclusion += (
                f"持「{_short(lose_option, 36)}」说法的{len(conflicting)}条证据"
                f"在来源可信度/独立来源数/论元完整度上处于劣势，作为少数意见保留。"
            )
        else:
            conclusion += "未检索到可与之抗衡的相反口径证据。"
    else:
        focus = _short(spec.question.rstrip("？?。 "), 48)
        conclusion = (
            f"就「{focus}」，综合{cluster_count}个独立来源的{len(supporting)}条逐字证据，"
            f"可确认：{support_text}。"
        )
        if conflicting:
            conclusion += (
                f"另有{len(conflicting)}条证据给出不同或补充口径，"
                f"经冲突消解后作为少数意见保留。"
            )
        else:
            conclusion += "现有材料中未发现与之直接矛盾且可核查的证据。"
    if resolution.reason:
        conclusion += f"（裁决依据：{resolution.reason}）"
    # 断言映射补充一条总括断言
    maps.append(
        {
            "assertion": f"该结论由 {len(supporting)} 条支持事实共同支撑",
            "fact_ids": [f.fact_id for f in supporting],
        }
    )
    return conclusion, maps


def build_dag(
    conclusion_id: str,
    spec: QuestionSpec,
    supporting: list[Fact],
    conflicting: list[Fact],
    resolution: Resolution,
    params: Params,
) -> dict:
    """构造 fact → 子结论 → 顶层结论 的 DAG。"""
    fact_statement = _short(_join_descriptions(supporting, 2), 160) or "无支持事实"
    conflict_statement = _short(resolution.reason, 160) or "未发现冲突"
    sub_facts = [f.fact_id for f in supporting[: params.conclusion_max_facts]]
    sub_conflicts = [f.fact_id for f in conflicting[: params.conclusion_max_facts]]
    nodes = [
        {
            "id": f"{conclusion_id}.sub_1",
            "type": "sub_conclusion",
            "label": "事实认定",
            "statement": fact_statement,
            "supporting_facts": sub_facts,
        },
        {
            "id": f"{conclusion_id}.sub_2",
            "type": "sub_conclusion",
            "label": "冲突评估",
            "statement": conflict_statement,
            "supporting_facts": sub_conflicts,
            "evidence_role": "conflict",
        },
        {
            "id": conclusion_id,
            "type": "conclusion",
            "label": "最终结论",
            "depends_on": [f"{conclusion_id}.sub_1", f"{conclusion_id}.sub_2"],
            "supporting_facts": [f.fact_id for f in supporting],
        },
    ]
    edges = [
        {"source": f"{conclusion_id}.sub_1", "target": conclusion_id},
        {"source": f"{conclusion_id}.sub_2", "target": conclusion_id},
    ]
    for fact_id in sub_facts:
        edges.append({"source": fact_id, "target": f"{conclusion_id}.sub_1"})
    for fact_id in sub_conflicts:
        edges.append({"source": fact_id, "target": f"{conclusion_id}.sub_2"})
    return {
        "root": conclusion_id,
        "nodes": nodes,
        "edges": edges,
        "depends_on": [f"{conclusion_id}.sub_1", f"{conclusion_id}.sub_2"],
    }


def validate_dag(dag: dict, supporting_ids: set[str]) -> list[str]:
    """检测自依赖、缺失节点与环。"""
    problems: list[str] = []
    nodes = {node["id"]: node for node in dag.get("nodes", [])}
    root = dag.get("root", "")
    if root not in nodes:
        problems.append(f"根节点缺失：{root}")
    for node in nodes.values():
        for dependency in node.get("depends_on", []):
            if dependency == node["id"]:
                problems.append(f"自依赖：{dependency}")
            if dependency not in nodes:
                problems.append(f"依赖节点缺失：{dependency}")

    visiting: set[str] = set()
    visited: set[str] = set()

    def visit(node_id: str) -> None:
        if node_id in visiting:
            problems.append(f"检测到环：{node_id}")
            return
        if node_id in visited or node_id not in nodes:
            return
        visiting.add(node_id)
        for dependency in nodes[node_id].get("depends_on", []):
            visit(dependency)
        visiting.discard(node_id)
        visited.add(node_id)

    visit(root)
    for node in nodes.values():
        for fact_id in node.get("supporting_facts", []):
            if fact_id not in supporting_ids and node.get("evidence_role") != "conflict":
                problems.append(f"子结论缺少支持事实：{fact_id}")
    return problems


__all__ = [
    "QuestionSpec",
    "parse_question",
    "score_facts",
    "Resolution",
    "resolve_conflict",
    "build_conclusion",
    "build_dag",
    "validate_dag",
]
