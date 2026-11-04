"""F-04 证据混合检索：BM25（段落）+ 字符 n-gram 余弦 + RRF 融合。

流程
----
1. **一级文档召回**：标题加权 BM25，先锁定与问题最相关的 ``top_docs`` 篇文档，
   解决 13 万字符长文里段落过多、单段 BM25 被稀释的问题。
2. **二级段落召回**：在候选文档的段落上分别计算 BM25 与字符 bigram 余弦，
   再用 Reciprocal Rank Fusion 合并两路排名。
3. **可解释**：返回每个候选的 BM25、余弦、RRF 分数与命中词，供可视化展示。

全部实现只依赖标准库，且对同一输入完全确定。
"""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass

from .config import (
    BOILERPLATE_WORDS,
    RE_NUMBER,
    RE_TIME,
    STOPWORDS,
    Params,
)
from .corpus import Paragraph, TopicCorpus, normalize_for_fingerprint

RE_TOKEN = re.compile(
    r"[A-Za-z0-9]+(?:[-–—._/][A-Za-z0-9]+)*|[\u4e00-\u9fff]+"
)
RE_SENTENCE_END = re.compile(r"[。！？!?；;]")
RE_LIST_LINE = re.compile(r"^\s*\d{1,2}[/／]\d{1,2}")
RE_KEY = re.compile(
    r"\d{4}年\d{1,2}月\d{1,2}日|"
    r"\d{1,2}月\d{1,2}日|"
    r"\d{1,2}时\d{1,2}分|"
    r"\d{1,2}点\d{1,2}分?|"
    r"\d+(?:\.\d+)?(?:%|％|万|亿|人|名|元|美元|公里|千米|米|岁|次|架|枚|辆|吨|平方公里|小时|分钟)"
)
RE_DIGITS = re.compile(r"\d+(?:\.\d+)?")

#: 稀有词项召回：文档频率不超过该值的词项单独召回其所在段落
RARE_DF_MAX = 4
RARE_TERM_LIMIT = 4
RARE_PARAGRAPHS_PER_TERM = 2


def is_low_value_paragraph(text: str) -> bool:
    """版面噪声判定：页脚、版权、导航列表、无句读短行不参与证据召回。"""
    stripped = text.strip()
    if len(stripped) < 24:
        return True
    if len(stripped) < 200 and any(word in stripped for word in BOILERPLATE_WORDS):
        return True
    if len(stripped) < 80 and not RE_SENTENCE_END.search(stripped):
        return True
    if len(stripped) < 80 and RE_LIST_LINE.match(stripped):
        return True
    lines = [line.strip() for line in stripped.splitlines() if line.strip()]
    if len(lines) >= 3:
        # 导航/推荐位：多行短标题堆叠，几乎没有完整句
        average = sum(len(line) for line in lines) / len(lines)
        sentence_lines = sum(1 for line in lines if RE_SENTENCE_END.search(line))
        if average < 40 and sentence_lines / len(lines) < 0.34:
            return True
    return False


def tokenize(text: str, drop_stop: bool = True) -> list[str]:
    """中文 bigram + 英文/数字 token + 日期/数值强 token。

    * 中文按二元组切分（无需词典，召回稳定）；
    * 日期、时刻、带单位数值额外保留整体 token，避免 ``10时52分`` 被拆散；
    * 停用词只过滤中文二元组，数字与日期永不丢弃。
    """
    lowered = text.lower()
    tokens: list[str] = []
    for match in RE_KEY.finditer(lowered):
        tokens.append(match.group(0))
        tokens.extend(RE_DIGITS.findall(match.group(0)))
    for chunk in RE_TOKEN.findall(lowered):
        if not re.search(r"[\u4e00-\u9fff]", chunk):
            tokens.append(chunk)
            continue
        if len(chunk) == 1:
            if not drop_stop or chunk not in STOPWORDS:
                tokens.append(chunk)
            continue
        for i in range(len(chunk) - 1):
            gram = chunk[i : i + 2]
            if drop_stop and gram in STOPWORDS:
                continue
            tokens.append(gram)
    return tokens


def char_ngrams(text: str, size: int = 2) -> Counter:
    """归一化后的字符 n-gram 词频（用于余弦相似度）。"""
    norm = normalize_for_fingerprint(text)
    if len(norm) < size:
        return Counter([norm]) if norm else Counter()
    return Counter(norm[i : i + size] for i in range(len(norm) - size + 1))


@dataclass
class Candidate:
    """一个检索候选（段落级）。"""

    paragraph: Paragraph
    bm25: float = 0.0
    cosine: float = 0.0
    rrf: float = 0.0
    doc_score: float = 0.0
    title_hit: bool = False
    matched_terms: tuple[str, ...] = ()

    @property
    def rank_score(self) -> float:
        return self.rrf + 0.05 * self.doc_score


class BM25:
    """经典 BM25（k1/b 可配），用于段落与文档两种粒度。"""

    def __init__(self, texts: list[str], params: Params) -> None:
        self.params = params
        self.tfs: list[Counter] = []
        self.lengths: list[int] = []
        self.df: Counter = Counter()
        for text in texts:
            tf = Counter(tokenize(text))
            self.tfs.append(tf)
            self.lengths.append(sum(tf.values()))
            for term in tf:
                self.df[term] += 1
        self.size = len(texts)
        self.avg_length = sum(self.lengths) / max(1, self.size)

    def idf(self, term: str) -> float:
        df = self.df.get(term, 0)
        return math.log(1 + (self.size - df + 0.5) / (df + 0.5))

    def score(self, query_terms: list[str], index: int) -> float:
        if index >= self.size:
            return 0.0
        tf = self.tfs[index]
        length = self.lengths[index]
        denominator_scale = self.params.bm25_k1 * (
            1 - self.params.bm25_b + self.params.bm25_b * length / max(1e-9, self.avg_length)
        )
        total = 0.0
        for term in query_terms:
            freq = tf.get(term, 0)
            if not freq:
                continue
            total += (
                self.idf(term)
                * freq
                * (self.params.bm25_k1 + 1)
                / (freq + denominator_scale)
            )
        return total

    def coverage(self, terms: list[str], index: int) -> float:
        """IDF 加权的词项覆盖率（0~1），用于选项对齐。

        保留 ``terms`` 中的重复项：数值/日期词在 :func:`option_terms` 中被
        有意重复，以便在覆盖率里获得更高权重。
        """
        if not terms or index >= self.size:
            return 0.0
        tf = self.tfs[index]
        total = 0.0
        hit = 0.0
        for term in terms:
            weight = self.idf(term)
            total += weight
            if tf.get(term, 0):
                hit += weight
        return hit / total if total else 0.0


class HybridIndex:
    """文档 + 段落两级混合检索索引。"""

    def __init__(self, corpus: TopicCorpus, params: Params) -> None:
        self.corpus = corpus
        self.params = params
        self.paragraphs = corpus.paragraphs
        self._build_doc_index()
        self._build_paragraph_index()

    def _build_doc_index(self) -> None:
        texts = []
        doc_ids = []
        for doc in self.corpus.documents:
            # 标题重复三次，强化主题词；正文**全量**入索引：
            # 13 万字符级别的通稿常把关键事实分散在深处，截断会直接丢召回。
            header = f"{doc.title} {doc.title} {doc.title}"
            texts.append(header + " " + doc.content)
            doc_ids.append(doc.doc_id)
        self.doc_bm25 = BM25(texts, self.params)
        self.doc_ids = doc_ids
        self.doc_pos = {doc_id: i for i, doc_id in enumerate(doc_ids)}

    def _build_paragraph_index(self) -> None:
        texts = [f"{p.title}\n{p.text}" for p in self.paragraphs]
        self.para_bm25 = BM25(texts, self.params)
        self.para_ngrams = [char_ngrams(p.text) for p in self.paragraphs]
        self.para_norms = [
            math.sqrt(sum(v * v for v in grams.values())) for grams in self.para_ngrams
        ]
        self.para_terms = [set(tokenize(p.text)) for p in self.paragraphs]
        by_doc: dict[str, list[int]] = {}
        for index, paragraph in enumerate(self.paragraphs):
            by_doc.setdefault(paragraph.doc_id, []).append(index)
        self.paragraphs_by_doc = by_doc
        # 版面噪声只判定一次：全局召回每次查询都要遍历全部段落
        self.usable_indices = [
            index
            for index, paragraph in enumerate(self.paragraphs)
            if not is_low_value_paragraph(paragraph.text)
        ]
        self.usable_set = set(self.usable_indices)

    # ------------------------------------------------------------------
    # 排序
    # ------------------------------------------------------------------
    def _doc_ranking(self, query: list[str]) -> list[tuple[float, str]]:
        scored = [
            (self.doc_bm25.score(query, i), doc_id)
            for i, doc_id in enumerate(self.doc_ids)
        ]
        return sorted(scored, key=lambda item: (-item[0], item[1]))

    def _expand_query(self, query: list[str]) -> list[str]:
        """伪相关反馈式检索词改写：把首轮高分段落里的稀有共现词并入问句。

        无大模型可用时，问句与原文常常只差一个称呼（“伤亡人数” vs “遇难者
        数量”）。首轮 BM25 已能找回一部分对段落，其中反复出现、但在全语料里
        依旧稀有的词项，正是这个专题的“别名词”，补进查询即可召回用另一套
        说法写成的段落。提词带 df 上限与共现次数门槛，避免引入泛化词造成漂移。

        实测（6 专题 LOTO）：补 2 词 F1 0.216→0.205，补 4 词→0.180。原因是
        提词来自高分段落而非黄金段落，会把“同主题但不同事实”的段落一并召回，
        挤掉真正的答案段。默认关闭（``prf_terms=0``），仅在召回优先场景开启。
        """
        if self.params.prf_terms <= 0:
            return query
        base = set(query)
        scored = [
            (self.para_bm25.score(query, i), i) for i in self.usable_indices
        ]
        scored.sort(key=lambda item: (-item[0], self.paragraphs[item[1]].para_id))
        tops = [i for score, i in scored[: self.params.prf_paragraphs] if score > 0]
        if len(tops) < 2:
            return query
        freq: Counter = Counter()
        for index in tops:
            for term in self.para_terms[index]:
                if term in base or len(term) < 2:
                    continue
                freq[term] += 1
        df_limit = max(4, int(self.para_bm25.size * self.params.prf_df_max_ratio))
        ranked = [
            (hits * self.para_bm25.idf(term), term)
            for term, hits in freq.items()
            if hits >= self.params.prf_min_hits
            and self.para_bm25.df.get(term, 0) <= df_limit
        ]
        ranked.sort(key=lambda item: (-item[0], item[1]))
        return query + [term for _weight, term in ranked[: self.params.prf_terms]]

    def _cosine(self, query_grams: Counter, index: int) -> float:
        grams = self.para_ngrams[index]
        if not grams or not query_grams:
            return 0.0
        dot = 0.0
        for gram, count in query_grams.items():
            dot += count * grams.get(gram, 0)
        if dot == 0:
            return 0.0
        norm = self.para_norms[index]
        query_norm = math.sqrt(sum(v * v for v in query_grams.values()))
        return dot / (norm * query_norm) if norm and query_norm else 0.0

    def search(self, question: str, extra_terms: list[str] | None = None) -> list[Candidate]:
        """返回按融合分数排序的候选段落。

        ``extra_terms`` 用于补充问题文本之外的检索项（例如选项里的评价性
        同义词、时间/编号锚点）。原文通常不会复述“正面/负面”这类判断词，
        只靠问题字面会漏掉真正表态的段落。
        """
        query = list(dict.fromkeys(tokenize(question) + list(extra_terms or [])))
        query = self._expand_query(query)
        if not query:
            return []
        doc_ranking = self._doc_ranking(query)
        top_docs = {doc_id for score, doc_id in doc_ranking[: self.params.top_docs] if score > 0}
        if not top_docs:
            top_docs = set(self.doc_ids[: self.params.top_docs])
        doc_score = {doc_id: score for score, doc_id in doc_ranking}

        # 召回是三路并集，任何一路命中都能进入候选池：
        #   A. 文档级 Top-N 内每篇取前若干段（保护长文深处的关键段落）；
        #   B. 全局段落 BM25 Top-M（绕开文档级截断：文档级排序在“全语料都在
        #      讲同一主角”时几乎没有区分度，黄金文档可能根本进不了 Top-25）；
        #   C. 稀有词项全局精确召回（专属名词、英文术语、精确时刻）。
        rare_terms = [
            term
            for term in query
            if self.para_bm25.df.get(term, 0) <= RARE_DF_MAX
        ][:RARE_TERM_LIMIT]
        candidates: list[int] = []
        selected: set[int] = set()

        for _score, doc_id in doc_ranking[: self.params.top_docs]:
            if doc_id not in top_docs:
                continue
            doc_indices = self.paragraphs_by_doc.get(doc_id, [])
            indices = [i for i in doc_indices if i in self.usable_set]
            if not indices:
                continue
            # 配额随文档规模放宽：通稿/汇编类长文（上千段）里同一事件的关键
            # 事实分散在数十段，固定 10 段配额会把它们整体挤掉。
            quota = max(
                self.params.paragraphs_per_doc,
                min(
                    60,
                    math.ceil(len(doc_indices) * self.params.paragraphs_per_doc_ratio),
                ),
            )
            local = sorted(
                indices,
                key=lambda i: (
                    -self.para_bm25.score(query, i),
                    self.paragraphs[i].para_id,
                ),
            )[:quota]
            candidates.extend(local)
            selected.update(local)

        if self.params.global_paragraph_top > 0:
            global_scored = sorted(
                self.usable_indices,
                key=lambda i: (
                    -self.para_bm25.score(query, i),
                    self.paragraphs[i].para_id,
                ),
            )[: self.params.global_paragraph_top]
            for index in global_scored:
                if index not in selected:
                    candidates.append(index)
                    selected.add(index)

        # 稀有词项召回**绕过版面噪声过滤**：表格化的事实条目常被判成导航行，
        # 但其中恰好包含 F-16、精确时刻这类唯一锚点，是无可替代的证据。
        for term in rare_terms:
            hits = [
                i
                for i in range(len(self.paragraphs))
                if self.para_bm25.tfs[i].get(term, 0) and len(self.paragraphs[i].text.strip()) >= 24
            ]
            hits.sort(
                key=lambda i: (
                    -self.para_bm25.score([term], i),
                    self.paragraphs[i].para_id,
                )
            )
            for index in hits[:RARE_PARAGRAPHS_PER_TERM]:
                if index not in selected:
                    candidates.append(index)
                    selected.add(index)

        if not candidates:
            candidates = list(self.usable_indices)

        query_grams = Counter()
        norm = normalize_for_fingerprint(question)
        for i in range(len(norm) - 1):
            query_grams[norm[i : i + 2]] += 1
        query_set = set(query)

        bm25_scored = sorted(
            candidates,
            key=lambda i: (
                -self.para_bm25.score(query, i),
                self.paragraphs[i].para_id,
            ),
        )
        cosine_scored = sorted(
            candidates,
            key=lambda i: (
                -self._cosine(query_grams, i),
                self.paragraphs[i].para_id,
            ),
        )
        bm25_rank = {index: rank for rank, index in enumerate(bm25_scored)}
        cosine_rank = {index: rank for rank, index in enumerate(cosine_scored)}

        results: list[Candidate] = []
        for index in candidates:
            bm25 = self.para_bm25.score(query, index)
            cosine = self._cosine(query_grams, index)
            rrf = (
                self.params.bm25_weight
                / (self.params.rrf_k + bm25_rank[index] + 1)
                + self.params.cosine_weight
                / (self.params.rrf_k + cosine_rank[index] + 1)
            )
            paragraph = self.paragraphs[index]
            matched = tuple(sorted(query_set & self.para_terms[index], key=len, reverse=True))
            title_tokens = set(tokenize(paragraph.title))
            title_hit = bool(set(query) & title_tokens)
            if title_hit:
                rrf *= self.params.title_boost
            results.append(
                Candidate(
                    paragraph=paragraph,
                    bm25=bm25,
                    cosine=cosine,
                    rrf=rrf,
                    doc_score=doc_score.get(paragraph.doc_id, 0.0),
                    title_hit=title_hit,
                    matched_terms=matched[:12],
                )
            )
        results.sort(key=lambda c: (-c.rank_score, c.paragraph.para_id))
        return self._balanced_truncate(results, bm25_rank, cosine_rank, query)

    def _balanced_truncate(
        self,
        results: list[Candidate],
        bm25_rank: dict[int, int],
        cosine_rank: dict[int, int],
        query: list[str],
    ) -> list[Candidate]:
        """按来源分名额截断，而不是让 RRF 一家说了算。

        通稿/汇编类文档的段落 BM25 高、但与问句的字面 n-gram 重合少，
        纯 RRF 会被“逐字复述问句”的短新闻整体挤到预算之外。给 BM25 与
        余弦各留固定名额，能把这类真实证据保进候选池。
        """
        budget = self.params.top_paragraphs
        if budget <= 0 or len(results) <= budget:
            return results
        share = self.params.bm25_quota_share
        if share <= 0:
            # 0 = 纯 RRF：实测端到端 F1 最优，默认走这条
            return results[:budget]
        bm25_quota = int(budget * share)
        cosine_quota = int(budget * (1.0 - share) / 2)
        rrf_quota = budget - bm25_quota - cosine_quota

        by_index = {
            self._paragraph_position(c.paragraph): c
            for c in results
            if self._paragraph_position(c.paragraph) is not None
        }
        ordered: list[Candidate] = []
        seen: set[int] = set()

        def take(items: list[tuple[int, int]], limit: int) -> None:
            for index, _rank in items:
                if len(seen) >= budget or limit <= 0:
                    return
                candidate = by_index.get(index)
                if candidate is None or index in seen:
                    continue
                ordered.append(candidate)
                seen.add(index)
                limit -= 1

        # 1) RRF 总榜（默认融合口径）
        for candidate in results:
            if len(ordered) >= rrf_quota:
                break
            index = self._paragraph_position(candidate.paragraph)
            if index is not None and index not in seen:
                ordered.append(candidate)
                seen.add(index)
        # 2) 纯 BM25 榜（长文/汇编里的高词频证据）
        take(sorted(bm25_rank.items(), key=lambda kv: kv[1]), bm25_quota)
        # 3) 纯余弦榜（措辞与问句接近的报道）
        take(sorted(cosine_rank.items(), key=lambda kv: kv[1]), cosine_quota)
        # 4) 名额没用完时回到 RRF 顺序补齐
        for candidate in results:
            if len(ordered) >= budget:
                break
            index = self._paragraph_position(candidate.paragraph)
            if index is not None and index not in seen:
                ordered.append(candidate)
                seen.add(index)
        return ordered

    # ------------------------------------------------------------------
    # 供立场判定复用的词频接口
    # ------------------------------------------------------------------
    def term_coverage(self, terms: list[str], paragraph: Paragraph) -> float:
        index = self._paragraph_position(paragraph)
        return self.para_bm25.coverage(terms, index) if index is not None else 0.0

    def _paragraph_position(self, paragraph: Paragraph) -> int | None:
        cached = getattr(self, "_position_cache", None)
        if cached is None:
            cached = {p.para_id: i for i, p in enumerate(self.paragraphs)}
            self._position_cache = cached
        return cached.get(paragraph.para_id)


RE_RANGE_SPLIT = re.compile(r"至|到|[-—–~～]")


def _time_atoms(text: str) -> list[str]:
    """把“10时52分至59分”这类区间拆成“10时52分”“59分”两个可命中的原子。"""
    atoms: list[str] = []
    for match in RE_TIME.finditer(text):
        for part in RE_RANGE_SPLIT.split(match.group(0)):
            part = part.strip()
            if part and re.search(r"\d", part):
                atoms.append(part)
    return atoms


def option_terms(option: str) -> list[str]:
    """把问题中的一个选项压缩为高辨识度词项。

    关键点：
    * 日期/时刻/带单位数值保留**整体 token**，不再拆成 ``10`` ``时`` ``52`` ``分``；
    * 时间区间拆为原子，避免“10时52分至59分”整体永远无法命中；
    * 选项里没有的裸数字不参与匹配，避免“同一天”造成伪对齐；
    * 中文只保留二元组，单字（时/分/为/准）噪声太大。
    """
    terms: list[str] = _time_atoms(option)
    for match in RE_NUMBER.finditer(option):
        terms.append(match.group(0))
        terms.extend(RE_DIGITS.findall(match.group(0)))
    for token in tokenize(option):
        if len(token) < 2:
            continue
        if re.fullmatch(r"\d+", token):
            continue
        terms.append(token)
    # 去重保序
    return list(dict.fromkeys(terms))


def option_anchor_terms(option: str) -> list[str]:
    """选项中的硬锚点：完整日期/时刻/带单位数值（时间区间拆为原子）。"""
    anchors = _time_atoms(option)
    anchors.extend(match.group(0) for match in RE_NUMBER.finditer(option))
    return list(dict.fromkeys(anchors))


__all__ = [
    "tokenize",
    "char_ngrams",
    "Candidate",
    "BM25",
    "HybridIndex",
    "option_terms",
    "option_anchor_terms",
]
