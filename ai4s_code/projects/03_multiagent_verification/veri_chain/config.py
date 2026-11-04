"""赛道 03 · 多智能体可信研判与证据链溯源 —— 集中配置。

设计原则
--------
1. **口径唯一**：语料路径、分词规则、停用词、冲突消解策略枚举、验收门槛
   只在本文件定义一次，模块之间不重复造轮子。
2. **零第三方依赖**：只使用 Python 标准库，保证离线环境可直接运行。
3. **不硬编码样例答案**：本文件只描述通用规则与阈值，不包含任何专题的
   结论、事实或证据文本；评测阶段读取的标准答案仅用于打分，不进入推理链路。
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, fields, replace
from pathlib import Path

#: 项目版本（写入导出 JSON，便于重放）
PIPELINE_VERSION = "veri-chain-v1.0"

#: 仓库根目录：projects/03_multiagent_verification/veri_chain/config.py → 上溯 3 层
REPO_ROOT = Path(__file__).resolve().parents[3]

#: 默认样例集根目录（每专题一个子目录，内含 raw_documents.json 等）
DEFAULT_TOPICS_ROOT = (
    REPO_ROOT / "多智能体可信研判与证据链溯源-2" / "样例集-拓尔思-20261012"
)

#: 语料文件名
RAW_DOCUMENTS = "raw_documents.json"
EVIDENCE_SAMPLES = "evidence_samples.json"
CONCLUSIONS = "conclusions.json"
QUESTIONS = "questions.json"  # 测试集若只给问题清单，可用该文件名

#: 输出契约字段（与样例 conclusions.json 同构）
OUTPUT_FIELDS = (
    "question_id",
    "question",
    "conclusion_id",
    "conclusion",
    "supporting_facts",
    "conflicting_facts",
    "conflict_resolution",
    "evidence_clusters",
    "depends_on",
)

#: 立场标签（与样例 verdict_label 取值一致）
VERDICT_FULL = "full_support"
VERDICT_PARTIAL = "partial_support"
VERDICT_CONFLICT = "conflict"
VERDICT_NEUTRAL = "neutral"
VERDICTS = (VERDICT_FULL, VERDICT_PARTIAL, VERDICT_CONFLICT, VERDICT_NEUTRAL)

#: 冲突消解策略（与样例 resolution_type 取值一致）
STRATEGY_MAJORITY = "Majority_Vote"
STRATEGY_PRIORITY = "Source_Priority"
STRATEGY_RECENT = "Most_Recent"
STRATEGY_CREDIBILITY = "Credibility"
STRATEGY_OTHER = "Other"
STRATEGIES = (
    STRATEGY_PRIORITY,
    STRATEGY_CREDIBILITY,
    STRATEGY_RECENT,
    STRATEGY_MAJORITY,
    STRATEGY_OTHER,
)

#: 立场判定用否定词（出现即降低“支持”置信度）
NEGATION_WORDS: tuple[str, ...] = (
    "不是",
    "并未",
    "没有",
    "并非",
    "否认",
    "驳斥",
    "不实",
    "谣言",
    "未发生",
    "未出现",
    "无证据",
    "不足以",
    "不得",
    "不能",
    "不会",
    "不存在",
)

#: 转折词：前后半句可能分属不同立场
CONTRAST_WORDS: tuple[str, ...] = ("但", "但是", "然而", "不过", "却", "反而", "仅", "只是")

#: 权威来源信号词（与 source_credibility 一起作为来源优先级证据）
OFFICIAL_WORDS: tuple[str, ...] = (
    "官方",
    "通报",
    "公告",
    "声明",
    "发布",
    "新闻发布会",
    "新华社",
    "人民日报",
    "央视",
    "总台",
    "政府",
    "外交部",
    "国防部",
    "应急指挥部",
    "公安局",
    "调查组",
    "委员会",
    "法院",
    "检察院",
    "统计局",
)

#: 一手/官方域名信号（仅作辅助，不依赖 URL 是否可访问）
OFFICIAL_DOMAIN_HINTS: tuple[str, ...] = (
    "gov.cn",
    "xinhuanet.com",
    "news.cn",
    "people.com.cn",
    "cctv.com",
    "chinadaily.com.cn",
    "thepaper.cn",
    "caixin.com",
)

#: 版面噪声：页脚、版权、相关推荐、客户端引导等，不应作为证据段落
BOILERPLATE_WORDS: tuple[str, ...] = (
    "版权所有",
    "责任编辑",
    "免责声明",
    "未经授权",
    "相关推荐",
    "相关阅读",
    "原标题",
    "扫码",
    "客户端",
    "点击查看",
    "关注我们",
    "微信公众号",
    "返回首页",
    "上一篇",
    "下一篇",
    "特别声明",
    "用户上传",
    "举报",
    "登录",
    "注册",
)

#: 评价性选项的同义词组：选项本身是“正面/负面/属实/不实”等判断词时，
#: 原文通常不会复述该词，需要按语义组扩展检索词项。
EVALUATIVE_LEXICON: dict[str, tuple[str, ...]] = {
    "正面": ("肯定", "赞扬", "称赞", "感谢", "支持", "鼓励", "帮助", "收获", "扎实", "很好", "优秀", "底气", "氛围"),
    "负面": ("批评", "不满", "抱怨", "失望", "挫败", "压力", "困难", "质疑", "打击", "气馁", "discouraged"),
    "属实": ("证实", "确认", "确有", "确实", "承认", "属实", "得到确认"),
    "不实": ("否认", "辟谣", "不实", "谣言", "并非", "未获", "无证据", "未证实"),
    "成立": ("成立", "支持", "证实", "认定", "确凿", "经查"),
    "不成立": ("不成立", "否认", "驳回", "无证据", "未证实", "缺乏依据", "为时过早"),
}

#: 起始时刻类问题的物理发生信号（优先于后果通报）
ONSET_MECHANISM_WORDS: tuple[str, ...] = (
    "冰岩崩",
    "冰川",
    "断裂",
    "启动",
    "地震台站",
    "监测数据",
    "监控记录",
    "时间戳",
    "遥感",
    "发生时间",
)
ONSET_CONSEQUENCE_WORDS: tuple[str, ...] = (
    "造成",
    "伤亡",
    "失联",
    "遇难",
    "情况通报",
    "发布通知",
)

#: 查证型问题（能否/是否……判定、证实）的“证据状态”词：
#: 出现这些表述往往就是对“能否认定”的直接回答。
VERIFICATION_WORDS: tuple[str, ...] = (
    "尚未",
    "并未",
    "未给出",
    "未认定",
    "未证实",
    "无法",
    "难以",
    "为时过早",
    "各执一词",
    "单方",
    "没有证据",
    "缺乏证据",
    "尚不能",
    "不能认定",
    "不足以",
)

#: 定义型问题（“原意指什么”）的解释性信号：出现这些词的段落
#: 更可能是在解释被定义词，而不是仅仅复述它。
DEFINITION_CUE_WORDS: tuple[str, ...] = (
    "意思",
    "指的是",
    "所谓",
    "原话",
    "原意",
    "语境",
    "回忆",
    "表示",
    "称",
    "说",
    "解释",
    "访谈",
    "采访",
    "感到",
    "表述",
)


#: 中文停用词（单字与高频二元组），用于检索与选项对齐时降噪
STOPWORDS: frozenset[str] = frozenset(
    """
    的 了 和 与 及 或 是 在 有 为 对 以 于 之 其 而 也 都 就 这 那 哪 个 们 我 你 他 她 它
    不 没 很 更 最 可 要 会 能 应 将 把 被 从 到 由 中 上 下 一 二 三 四 五 六 七 八 九 十
    呢 吗 啊 吧 着 过 得 地 所 该 此 等 各 每 又 再 还 并 且 因 但 却 则 若 如 即 使 让
    问题 方面 情况 相关 进行 表示 认为 目前 截至 关于 对于 以及 其中 同时 已经 可以 能够
    是否 能否 到底 究竟 如何 什么 怎么 哪些 哪个 哪些 哪方 哪一方 一方 双方 所称 所谓
    为准 还是 或者 应以 应该 认定 判断 依据 根据 显示 表明 指出 介绍 报道 消息 人士
    """.split()
)

#: 问题中的框架性短语：解析选项时剔除，检索时降权
QUESTION_FRAMES: tuple[str, ...] = (
    "请问",
    "到底",
    "究竟",
    "应以",
    "为准",
    "还是以",
    "还是",
    "或者",
    "能否",
    "是否",
    "是不是",
    "所称",
    "所谓",
    "以哪方口径为准",
    "以哪一方为准",
    "哪一方",
    "哪方",
    "有可核查证据支持",
    "如何统一",
    "原意指什么",
    "原意是什么",
)

# ---------- 正则：抽取论元 ----------

RE_TIME = re.compile(
    r"(?:\d{4}年)?\d{1,2}月\d{1,2}日|"
    r"\d{4}-\d{1,2}-\d{1,2}|"
    r"\d{1,2}时\d{1,2}分(?:许|左右|至\d{1,2}分)?|"
    r"\d{1,2}点\d{1,2}分?|"
    r"当地时间|当天|次日|当日"
)
RE_NUMBER = re.compile(
    r"\d+(?:\.\d+)?\s*(?:%|％|万|亿|人|名|元|美元|公里|千米|米|岁|次|架|枚|辆|吨|平方米|平方公里|小时|分钟)"
)
RE_PLACE = re.compile(
    r"[\u4e00-\u9fff]{2,10}(?:省|市|县|区|镇|乡|村|口岸|机场|边境|边境地区|海峡|山脉|河|湖|岛|港)"
)
RE_LATIN = re.compile(r"[A-Za-z][A-Za-z0-9\-\.]{1,20}")
RE_QUOTED = re.compile(r"[「“\"']([^」”\"']{2,40})[」”\"']")

#: 句子切分：保留分隔符，偏移可精确还原
RE_SENTENCE = re.compile(r"(?<=[。！？!?；;\n])")

#: 段落文本两端空白/换行裁剪（引用仍为原文精确子串）
RE_EDGE_SPACE = re.compile(r"^\s+|\s+$")


@dataclass(frozen=True)
class Params:
    """推理与评测共用的超参数（全部可在 CLI 覆盖）。"""

    # ---------- F-02 去重 ----------
    simhash_bits: int = 64
    simhash_max_samples: int = 2400      # 每篇文档最多取多少个 shingle 参与指纹
    hamming_threshold: int = 3           # 段落近重复汉明距离阈值
    minhash_permutations: int = 64
    jaccard_threshold: float = 0.80      # 文档级聚簇阈值

    # ---------- F-04 检索 ----------
    top_docs: int = 25                   # 一级文档召回数
    paragraphs_per_doc: int = 10         # 每个召回文档至少保留的段落数（长文覆盖）
    paragraphs_per_doc_ratio: float = 0.04  # 长文按比例放宽配额（96 段的长文→ 最多 60 段）
    top_paragraphs: int = 100            # 二级段落召回上限
    global_paragraph_top: int = 240      # 全局段落 BM25 召回数（绕开文档级截断）
    bm25_k1: float = 1.5
    bm25_b: float = 0.75
    rrf_k: int = 60
    bm25_weight: float = 1.0
    cosine_weight: float = 0.8
    title_boost: float = 1.35            # 标题命中加权
    bm25_quota_share: float = 0.0        # 候选池按来源分名额：0=纯 RRF；0.35=召回优先（见 README）
    #: 伪相关反馈式检索词改写：首轮高分段落里与问句共现的稀有词，
    #: 用来补全问句没有写出的同义/别名表述（0=关闭改写）
    prf_terms: int = 0
    prf_paragraphs: int = 12            # 参与提词的首轮高分段落数
    prf_min_hits: int = 2               # 至少出现在多少个首轮高分段落里
    prf_df_max_ratio: float = 0.01      # 提词的 df 上限（占段落总数比例）

    # ---------- F-05/F-06 立场与消解 ----------
    #: 论元槽位计分权重：0=纯词面覆盖率（实测最优，默认）；>0 时按
    #: 时间/数值/主体/内容四类槽位命中给证据加分（见 README「论元槽位计分」）。
    #: 实测 6 专题 LOTO：0.2→F1 0.204、0.5→0.198、1.0→0.151，均劣于 0.0 的 0.216，
    #: 但冲突识别率从 0.278 升到 0.333（0.2）/0.389（0.5），属于指标取舍开关。
    slot_weight: float = 0.0
    min_option_coverage: float = 0.18    # 选项对齐覆盖率低于该值视为证据不足
    min_fact_relevance: float = 0.05     # 段落/句窗与问题的基本相关度门槛
    decision_margin: float = 0.10        # A/B 两侧分差低于该值 → 不下二元结论
    credibility_weight: float = 1.0      # 来源可信度在加权投票中的权重
    recency_weight: float = 0.15
    completeness_weight: float = 0.10
    cluster_penalty: float = 0.55        # 同簇第 2 条起证据的权重折扣

    # ---------- 输出规模 ----------
    support_max: int = 6
    conflict_max: int = 6
    max_per_cluster: int = 2
    #: 证据选择的边际信息折扣：0=按分数取（实测精确率最高）；
    #: >0 时对与已选证据锚点重合的候选打折，证据更多样但精确率下降
    selection_diversity: float = 0.0
    fact_des_chars: int = 110
    #: 结论复述的事实条数：4 条时要素覆盖 0.253→0.272，4 条以上不再变化
    conclusion_max_facts: int = 4

    # ---------- F-08 锚定 ----------
    fuzzy_ratio: float = 0.90            # 模糊匹配最低相似度
    quote_max_chars: int = 4000          # 超长引用截断上限，防止导出体积失控

    def to_dict(self) -> dict:
        return asdict(self)

    def with_overrides(self, overrides: dict) -> "Params":
        known = {f.name for f in fields(self)}
        unknown = sorted(set(overrides) - known)
        if unknown:
            raise ValueError(f"未知参数：{unknown}")
        return replace(self, **overrides)


#: 验收门槛：前 3 项来自开发文档第 10 节的结构性要求，后 4 项为回归护栏
ACCEPTANCE = {
    # 结构性硬门槛：由实现保证，任何回归都必须立即失败
    "anchor_success_rate_min": 1.00,     # 所有输出引用必须可精确回原文
    "dual_side_facts_max": 0,            # 同一 fact 不得同时出现在支持/冲突两侧
    "conflict_resolution_coverage_min": 1.00,  # 每条冲突都必须有策略与理由
    # 质量回归门槛：在 6 专题样例集上实测后设定的**回归护栏**（非目标值）。
    # 依据见 README：证据池候选召回上限约 47%（黄金证据只有一半进入 Top-100
    # 候选段落），因此精确率不可能接近 1；门槛用于防止后续改动劣化。
    "evidence_precision_min": 0.20,
    "evidence_f1_min": 0.16,
    "conflict_identification_rate_min": 0.26,
    "conclusion_element_coverage_min": 0.21,
}

__all__ = [
    "PIPELINE_VERSION",
    "REPO_ROOT",
    "DEFAULT_TOPICS_ROOT",
    "RAW_DOCUMENTS",
    "EVIDENCE_SAMPLES",
    "CONCLUSIONS",
    "QUESTIONS",
    "OUTPUT_FIELDS",
    "VERDICT_FULL",
    "VERDICT_PARTIAL",
    "VERDICT_CONFLICT",
    "VERDICT_NEUTRAL",
    "VERDICTS",
    "STRATEGY_MAJORITY",
    "STRATEGY_PRIORITY",
    "STRATEGY_RECENT",
    "STRATEGY_CREDIBILITY",
    "STRATEGY_OTHER",
    "STRATEGIES",
    "NEGATION_WORDS",
    "CONTRAST_WORDS",
    "OFFICIAL_WORDS",
    "OFFICIAL_DOMAIN_HINTS",
    "BOILERPLATE_WORDS",
    "EVALUATIVE_LEXICON",
    "ONSET_MECHANISM_WORDS",
    "ONSET_CONSEQUENCE_WORDS",
    "VERIFICATION_WORDS",
    "DEFINITION_CUE_WORDS",
    "STOPWORDS",
    "QUESTION_FRAMES",
    "RE_TIME",
    "RE_NUMBER",
    "RE_PLACE",
    "RE_LATIN",
    "RE_QUOTED",
    "RE_SENTENCE",
    "RE_EDGE_SPACE",
    "Params",
    "ACCEPTANCE",
]
