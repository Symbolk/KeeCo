"""F-01 文档接入与段落索引 + F-02 同源去重/聚类。

关键约束
--------
* 段落偏移 **一律复用** ``raw_documents.json`` 中官方给出的
  ``paragraphs[].char_start/char_end``，不重新分句、不重新切段。
* 只有当某篇文档缺失 ``paragraphs`` 或偏移越界时，才退化为按换行切分，
  并在 ``doc.paragraph_fallback`` 上标记，便于审计。
* 去重使用两套指纹：
  - 文档级：MinHash（64 排列）估计 Jaccard，≥ 阈值聚为一簇；
  - 段落级：64 位 SimHash，汉明距离 ≤3 视为近重复（供证据簇内去重使用）。
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

from .config import (
    DEFAULT_TOPICS_ROOT,
    RE_EDGE_SPACE,
    RAW_DOCUMENTS,
    Params,
)

#: 指纹归一化：只保留中日韩文字、字母、数字
RE_FINGERPRINT = re.compile(r"[^0-9A-Za-z\u4e00-\u9fff]+")
#: 段落回退切分
RE_NEWLINE = re.compile(r"\n+")

_MERSENNE_61 = (1 << 61) - 1


@dataclass(frozen=True)
class Document:
    """一篇原始文档及其官方段落索引。"""

    doc_id: str
    title: str
    publish_time: str
    content: str
    paragraphs: tuple[tuple[str, int, int], ...]
    credibility: float
    url: str
    cluster_id: str = ""
    is_representative: bool = False
    paragraph_fallback: bool = False

    @property
    def length(self) -> int:
        return len(self.content)

    def paragraph_text(self, index: int) -> str:
        """按官方偏移取第 index 段原文。"""
        _, start, end = self.paragraphs[index]
        return self.content[start:end]

    @property
    def publish_iso(self) -> str:
        return self.publish_time or ""

    @property
    def timestamp(self) -> datetime | None:
        return parse_time(self.publish_time)


@dataclass(frozen=True)
class Paragraph:
    """段落索引项（相对 content 的绝对偏移）。"""

    para_id: str
    doc_id: str
    index: int
    text: str
    char_start: int
    char_end: int
    credibility: float
    cluster_id: str
    publish_time: str
    title: str

    @property
    def length(self) -> int:
        return self.char_end - self.char_start


@dataclass
class TopicCorpus:
    """一个专题的完整索引。"""

    name: str
    path: Path
    documents: list[Document]
    paragraphs: list[Paragraph]
    clusters: dict[str, list[str]]
    stats: dict

    def document(self, doc_id: str) -> Document | None:
        for doc in self.documents:
            if doc.doc_id == doc_id:
                return doc
        return None

    @property
    def doc_map(self) -> dict[str, Document]:
        return {doc.doc_id: doc for doc in self.documents}


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------


def parse_time(value: str) -> datetime | None:
    """尽量宽松地解析发布时间；统一返回带时区的 datetime（naive 按 UTC）。"""
    if not value:
        return None
    text = value.strip().replace("Z", "+00:00")
    parsed: datetime | None = None
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S", "%Y-%m-%d", "%Y/%m/%d"):
            try:
                parsed = datetime.strptime(text, fmt)
                break
            except ValueError:
                continue
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def normalize_for_fingerprint(text: str) -> str:
    """指纹归一化：去掉空白与标点，英文转小写。"""
    return RE_FINGERPRINT.sub("", text.lower())


def _stable_hash(text: str, seed: int) -> int:
    """稳定的 64 位哈希（跨进程一致，替代内置 hash）。"""
    digest = hashlib.blake2b(
        text.encode("utf-8", "ignore"), digest_size=8, person=str(seed % 65536).encode()
    ).digest()
    return int.from_bytes(digest, "big")


def shingles(text: str, size: int = 4, max_samples: int = 2400) -> set[str]:
    """字符 n-gram 集合；超长文本按滑动步长抽样，控制指纹成本。"""
    norm = normalize_for_fingerprint(text)
    if not norm:
        return set()
    if len(norm) <= size:
        return {norm}
    total = len(norm) - size + 1
    step = max(1, math.ceil(total / max_samples))
    return {norm[i : i + size] for i in range(0, total, step)}


def simhash64(text: str, max_samples: int = 2400, bits: int = 64) -> int:
    """64 位 SimHash：对 shingle 稳定哈希后按位加权投票。"""
    weights = [0] * bits
    grams = shingles(text, size=4, max_samples=max_samples)
    if not grams:
        return 0
    for gram in grams:
        h = _stable_hash(gram, 1)
        for bit in range(bits):
            weights[bit] += 1 if (h >> bit) & 1 else -1
    value = 0
    for bit in range(bits):
        if weights[bit] > 0:
            value |= 1 << bit
    return value


def hamming(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def minhash_signature(
    text: str, permutations: int = 64, max_samples: int = 2400
) -> tuple[int, ...]:
    """MinHash 签名：使用 (a*x+b) mod (2^61-1) 的通用哈希族。"""
    grams = shingles(text, size=4, max_samples=max_samples)
    if not grams:
        return tuple([_MERSENNE_61] * permutations)
    hashes = [_stable_hash(gram, 7) % _MERSENNE_61 for gram in grams]
    signature: list[int] = []
    for i in range(permutations):
        a = 1 + 2 * i
        b = 911 * i + 17
        signature.append(min((a * x + b) % _MERSENNE_61 for x in hashes))
    return tuple(signature)


def jaccard_estimate(sig_a: Iterable[int], sig_b: Iterable[int]) -> float:
    pairs = list(zip(sig_a, sig_b))
    if not pairs:
        return 0.0
    equal = sum(1 for a, b in pairs if a == b)
    return equal / len(pairs)


class _UnionFind:
    def __init__(self, size: int) -> None:
        self.parent = list(range(size))
        self.rank = [0] * size

    def find(self, x: int) -> int:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return
        if self.rank[ra] < self.rank[rb]:
            ra, rb = rb, ra
        self.parent[rb] = ra
        if self.rank[ra] == self.rank[rb]:
            self.rank[ra] += 1


# ---------------------------------------------------------------------------
# F-01 接入
# ---------------------------------------------------------------------------


def _fallback_paragraphs(content: str) -> list[tuple[str, int, int]]:
    """官方段落缺失时的兜底：按换行切分，仍然记录绝对偏移。"""
    spans: list[tuple[str, int, int]] = []
    start = 0
    for match in RE_NEWLINE.finditer(content):
        end = match.start()
        if end > start:
            spans.append(("", start, end))
        start = match.end()
    if start < len(content):
        spans.append(("", start, len(content)))
    if not spans:
        spans.append(("", 0, len(content)))
    return spans


def _valid_paragraphs(content: str, raw: object) -> list[tuple[str, int, int]]:
    """校验并复用官方段落偏移。"""
    spans: list[tuple[str, int, int]] = []
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, dict):
                continue
            try:
                start = int(item.get("char_start", -1))
                end = int(item.get("char_end", -1))
            except (TypeError, ValueError):
                continue
            if start < 0 or end <= start or end > len(content):
                continue
            spans.append((str(item.get("para_id", "")), start, end))
    return spans


def load_documents(path: Path) -> list[Document]:
    """读取 ``raw_documents.json``，复用官方段落偏移并做完整性校验。"""
    raw_path = Path(path)
    if raw_path.is_dir():
        raw_path = raw_path / RAW_DOCUMENTS
    with raw_path.open("r", encoding="utf-8") as handle:
        payload = json.load(handle)
    if isinstance(payload, dict):
        payload = payload.get("documents", payload.get("docs", []))
    if not isinstance(payload, list):
        raise ValueError(f"raw_documents.json 结构异常：{raw_path}")

    documents: list[Document] = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        doc_id = str(item.get("doc_id", "")).strip()
        content = str(item.get("content", ""))
        if not doc_id or not content:
            continue
        spans = _valid_paragraphs(content, item.get("paragraphs"))
        fallback = not spans
        if fallback:
            spans = _fallback_paragraphs(content)
        paragraphs = []
        for offset, (para_id, start, end) in enumerate(spans):
            pid = para_id or f"{doc_id}#p{offset + 1}"
            paragraphs.append((pid, start, end))
        try:
            credibility = float(item.get("source_credibility", 0.5))
        except (TypeError, ValueError):
            credibility = 0.5
        documents.append(
            Document(
                doc_id=doc_id,
                title=str(item.get("title", "")),
                publish_time=str(item.get("publish_time", "")),
                content=content,
                paragraphs=tuple(paragraphs),
                credibility=max(0.0, min(1.0, credibility)),
                url=str(item.get("content_url", "")),
                paragraph_fallback=fallback,
            )
        )
    if not documents:
        raise ValueError(f"未读到有效文档：{raw_path}")
    return documents


def list_topics(root: Path | None = None) -> list[Path]:
    """列出根目录下所有专题子目录（按名称排序，保证确定性）。"""
    base = Path(root) if root is not None else DEFAULT_TOPICS_ROOT
    if not base.exists():
        raise FileNotFoundError(f"样例集根目录不存在：{base}")
    return sorted(
        (p for p in base.iterdir() if p.is_dir() and (p / RAW_DOCUMENTS).exists()),
        key=lambda p: p.name,
    )


def load_questions(path: Path) -> list[dict]:
    """读取问题清单。

    只使用 ``question_id`` 与 ``question`` 两个字段；即使源文件是
    ``conclusions.json``，其结论与证据字段也 **不会** 进入推理链路。
    """
    candidates = [Path(path) / "questions.json", Path(path) / "conclusions.json"]
    for candidate in candidates:
        if not candidate.exists():
            continue
        with candidate.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
        if isinstance(payload, dict):
            payload = payload.get("questions", payload.get("conclusions", []))
        if not isinstance(payload, list):
            continue
        questions = []
        for index, item in enumerate(payload):
            if not isinstance(item, dict):
                continue
            question = str(item.get("question", "")).strip()
            if not question:
                continue
            questions.append(
                {
                    "question_id": str(item.get("question_id", f"q_{index + 1:03d}")),
                    "question": question,
                }
            )
        if questions:
            return questions
    return []


# ---------------------------------------------------------------------------
# F-02 去重 / 聚类
# ---------------------------------------------------------------------------


def cluster_documents(
    documents: list[Document], params: Params
) -> tuple[list[Document], dict[str, list[str]], dict]:
    """文档级 MinHash 聚簇，返回带簇号的新文档列表与簇统计。"""
    signatures = [
        minhash_signature(
            doc.content,
            permutations=params.minhash_permutations,
            max_samples=params.simhash_max_samples,
        )
        for doc in documents
    ]
    uf = _UnionFind(len(documents))
    for i in range(len(documents)):
        for j in range(i + 1, len(documents)):
            # 长度差异过大直接跳过，降低无效比较
            shorter = min(len(documents[i].content), len(documents[j].content))
            longer = max(len(documents[i].content), len(documents[j].content))
            if longer and shorter / longer < 0.25:
                continue
            if jaccard_estimate(signatures[i], signatures[j]) >= params.jaccard_threshold:
                uf.union(i, j)

    grouped: dict[int, list[int]] = {}
    for index in range(len(documents)):
        grouped.setdefault(uf.find(index), []).append(index)

    # 簇号按代表文档的 (可信度降序, 时间升序, doc_id) 稳定排序
    ordered_roots = sorted(
        grouped,
        key=lambda root: (
            -max(documents[i].credibility for i in grouped[root]),
            _time_key(documents[grouped[root][0]]),
            documents[grouped[root][0]].doc_id,
        ),
    )
    cluster_of: dict[int, str] = {}
    clusters: dict[str, list[str]] = {}
    for order, root in enumerate(ordered_roots, start=1):
        cluster_id = f"cl_{order:03d}"
        members = grouped[root]
        representative = max(
            members,
            key=lambda i: (documents[i].credibility, -_time_sort(documents[i]), -i),
        )
        for i in members:
            cluster_of[i] = cluster_id
        clusters[cluster_id] = [documents[i].doc_id for i in sorted(members)]

    updated = [
        Document(
            doc_id=doc.doc_id,
            title=doc.title,
            publish_time=doc.publish_time,
            content=doc.content,
            paragraphs=doc.paragraphs,
            credibility=doc.credibility,
            url=doc.url,
            cluster_id=cluster_of[index],
            is_representative=index
            == max(
                grouped[uf.find(index)],
                key=lambda i: (
                    documents[i].credibility,
                    -_time_sort(documents[i]),
                    -i,
                ),
            ),
            paragraph_fallback=doc.paragraph_fallback,
        )
        for index, doc in enumerate(documents)
    ]

    stats = {
        "raw_documents": len(documents),
        "unique_clusters": len(clusters),
        "duplicate_documents": len(documents) - len(clusters),
        "largest_cluster_size": max((len(v) for v in clusters.values()), default=0),
        "cluster_sizes": {k: len(v) for k, v in clusters.items()},
        "fallback_documents": sum(1 for doc in documents if doc.paragraph_fallback),
    }
    return updated, clusters, stats


def _time_key(doc: Document) -> float:
    """排序用的时间标量：缺失时间视为最晚。"""
    stamp = doc.timestamp
    return stamp.timestamp() if stamp is not None else float("inf")


def _time_sort(doc: Document) -> float:
    stamp = doc.timestamp
    return stamp.timestamp() if stamp is not None else 0.0


def build_corpus(path: Path, params: Params) -> TopicCorpus:
    """构建一个专题的文档、段落与簇索引。"""
    documents = load_documents(path)
    documents, clusters, stats = cluster_documents(documents, params)
    paragraphs: list[Paragraph] = []
    for doc in documents:
        for index, (para_id, start, end) in enumerate(doc.paragraphs):
            paragraphs.append(
                Paragraph(
                    para_id=para_id,
                    doc_id=doc.doc_id,
                    index=index,
                    text=doc.content[start:end],
                    char_start=start,
                    char_end=end,
                    credibility=doc.credibility,
                    cluster_id=doc.cluster_id,
                    publish_time=doc.publish_time,
                    title=doc.title,
                )
            )
    stats["paragraphs"] = len(paragraphs)
    stats["characters"] = sum(doc.length for doc in documents)
    stats["independent_sources"] = len(clusters)
    stats["topic"] = Path(path).name
    return TopicCorpus(
        name=Path(path).name,
        path=Path(path),
        documents=documents,
        paragraphs=paragraphs,
        clusters=clusters,
        stats=stats,
    )


# ---------------------------------------------------------------------------
# 证据簇内去重
# ---------------------------------------------------------------------------


def near_duplicate_paragraphs(
    paragraphs: list[Paragraph], params: Params
) -> dict[str, list[str]]:
    """段落级 SimHash 近重复分组（簇内二次去重，供证据加权用）。"""
    signatures = [
        simhash64(p.text, max_samples=params.simhash_max_samples)
        for p in paragraphs
    ]
    groups: dict[int, list[str]] = {}
    for index, paragraph in enumerate(paragraphs):
        assigned = False
        for key in list(groups):
            if hamming(signatures[index], signatures[key]) <= params.hamming_threshold:
                groups[key].append(paragraph.para_id)
                assigned = True
                break
        if not assigned:
            groups[index] = [paragraph.para_id]
    output: dict[str, list[str]] = {}
    for members in groups.values():
        for para_id in members:
            output[para_id] = members
    return output


__all__ = [
    "Document",
    "Paragraph",
    "TopicCorpus",
    "parse_time",
    "normalize_for_fingerprint",
    "shingles",
    "simhash64",
    "hamming",
    "minhash_signature",
    "jaccard_estimate",
    "load_documents",
    "list_topics",
    "load_questions",
    "cluster_documents",
    "build_corpus",
    "near_duplicate_paragraphs",
]
