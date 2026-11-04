"""F-07/F-08 知识库：从发榜方 KB-01~KB-04 文档抽取机理、限值与处置模板。

docx 同样是 ZIP+XML，用标准库解析正文段落即可，不需要 python-docx。
抽取是**只读、确定性**的：同一份文档每次得到同样的规则，便于复现与审计。
"""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree as ET

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_KNOWLEDGE_DIR = Path(__file__).resolve().parent.parent / "knowledge"

#: 各故障类型的机理要点（来自 KB-02 的“频谱特征”条目，作为证据解释的措辞依据）
_MECHANISM_FALLBACK: dict[str, tuple[str, ...]] = {
    "轴承磨损": (
        "包络谱中轴承特征频率（BPFO/BPFI/BSF）及其谐波抬升",
        "故障频率被 1X 调制，峭度与峰值因子上升",
    ),
    "转子不平衡": (
        "1X 转速频率主导，2X 分量通常远小于 1X",
        "径向振动 X 向大于 Y 向，幅值随负荷变化",
    ),
    "齿轮异常": (
        "啮合频率及其边带抬升，边带以 1X 为间隔",
        "断齿时出现宽频冲击并叠加啮合频率峰值",
    ),
    "润滑故障": (
        "宽频噪声抬升但无显著离散峰值",
        "轴承温度持续上升，常伴随金属摩擦异音",
    ),
}

#: 各故障类型的处置动作（KB-02 机理 + KB-03 规程），与严重度组合使用
_TYPE_ACTIONS: dict[str, str] = {
    "轴承磨损": "检查并更换受损轴承，复核润滑脂牌号与配合间隙",
    "转子不平衡": "执行动平衡校正，清理叶轮/风扇积灰并复测 1X 幅值",
    "齿轮异常": "检查齿面啮合与齿侧间隙，化验齿轮油并按需更换齿轮副",
    "润滑故障": "补油/换油并校验油温油压联锁，排查油路堵塞与油品乳化",
    "正常": "维持现行点检与定期维护制度",
}

#: 严重度对应的处置节奏（与 KB-03 的报警/危险限值口径一致）
_SEVERITY_ACTIONS: dict[int, tuple[str, ...]] = {
    1: ("维持现行点检与定期维护制度",),
    2: ("加密点检频次至每日 1 次", "记录趋势，两周内纳入检修计划"),
    3: ("安排停机检修，纳入最近一次定修", "检修前持续监测特征频率趋势"),
    4: ("降负荷运行至检修窗口", "尽快安排检修，缩短检修周期"),
    5: ("立即停机检修，禁止继续运行", "隔离设备并通知值班工程师到场确认"),
}

#: 若 KB 文档缺失时的兜底限值（KB-03 原文口径）
_FALLBACK_LIMITS = {
    "振动良好": 4.5,
    "振动报警": 7.1,
    "振动危险": 11.2,
    "轴承温度报警": 75.0,
    "轴承温度危险": 85.0,
}


@dataclass
class KnowledgeBase:
    mechanisms: dict[str, tuple[str, ...]] = field(default_factory=dict)
    limits: dict[str, float] = field(default_factory=dict)
    sources: list[str] = field(default_factory=list)

    # ---------------------------------------------------------------- 加载

    @classmethod
    def load(cls, directory: str | Path | None = None) -> "KnowledgeBase":
        root = Path(directory) if directory else _KNOWLEDGE_DIR
        kb = cls(mechanisms=dict(_MECHANISM_FALLBACK), limits=dict(_FALLBACK_LIMITS))
        if not root.exists():
            return kb
        for path in sorted(root.glob("KB-*.docx")):
            text = "\n".join(_paragraphs(path))
            if not text:
                continue
            kb.sources.append(path.name)
            kb._absorb(text)
        return kb

    def _absorb(self, text: str) -> None:
        # 振动限值：X/Y向≤4.5mm/s(良好), ≤7.1mm/s(报警), >11.2mm/s(危险)
        for label, pattern in (
            ("振动良好", r"≤\s*([\d.]+)\s*mm/s\s*[（(]良好"),
            ("振动报警", r"≤\s*([\d.]+)\s*mm/s\s*[（(]报警"),
            ("振动危险", r">\s*([\d.]+)\s*mm/s\s*[（(]危险"),
        ):
            match = re.search(pattern, text)
            if match:
                self.limits[label] = float(match.group(1))
        match = re.search(r"轴承温度限值[^\n]*?报警\s*([\d.]+)\s*°C", text)
        if match:
            self.limits["轴承温度报警"] = float(match.group(1))
        match = re.search(r"轴承温度限值[^\n]*?危险\s*([\d.]+)\s*°C", text)
        if match:
            self.limits["轴承温度危险"] = float(match.group(1))

        # 机理：把 KB-02 中每个故障类型后面的 • 条目收集起来
        for fault in _MECHANISM_FALLBACK:
            block = re.search(rf"{fault}\s*\n(.*?)(?=\n(?:轴承磨损|转子不平衡|齿轮异常|润滑故障)\s*\n|$)", text, re.S)
            if not block:
                continue
            bullets = [
                line.strip("• ").strip()
                for line in block.group(1).splitlines()
                if line.strip().startswith("•")
            ]
            if bullets:
                self.mechanisms[fault] = tuple(bullets[:4])

    # ---------------------------------------------------------------- 查询

    def mechanism(self, fault_type: str) -> str:
        bullets = self.mechanisms.get(fault_type, ())
        return "；".join(bullets[:2]) if bullets else "特征频率形态与已知故障模式不一致"

    def measures(self, fault_type: str, severity: int) -> list[str]:
        """F-08：处置建议必须与严重度一致（严重度 5 绝不出现“继续观察”）。"""
        severity = min(max(int(severity), 1), 5)
        steps = list(_SEVERITY_ACTIONS[severity])
        action = _TYPE_ACTIONS.get(fault_type)
        if action:
            steps.append(action)
        return steps

    def to_dict(self) -> dict:
        return {
            "sources": self.sources,
            "limits": self.limits,
            "mechanisms": {k: list(v) for k, v in self.mechanisms.items()},
        }


def _paragraphs(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
    out: list[str] = []
    for para in root.iter(_W + "p"):
        text = "".join(node.text or "" for node in para.iter(_W + "t")).strip()
        if text:
            out.append(text)
    return out


__all__ = ["KnowledgeBase"]
