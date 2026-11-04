"""集中配置：物理常数、判定阈值、版本号与知识库路径。

设计原则
--------
1. 所有可调参数集中在 :class:`Params`，可用外部 JSON 覆盖，便于答辩现场调参留痕。
2. 常数分两类：
   - **声明常数**：来自发榜方声明的开发配置（如光-泵浦转换斜率 0.15）。
   - **基线常数**：由数据在线估计（首个运行日的稳健中位数），保证因果性与可复现。
3. 本文件不含任何标签文件读取逻辑；``development_labels/`` 只在离线评分阶段使用。
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, fields, replace
from pathlib import Path

#: 写入每条输出记录的模型版本，用于审计与复现（分值维度：审计/可追溯）
MODEL_VERSION = "synergy-team-r2.0"

#: 与 knowledge/cause_taxonomy.csv 严格一致的原因闭集，禁止输出其他取值
CAUSE_CODES: tuple[str, ...] = (
    "ALIGNMENT",
    "CONTAMINATION",
    "PUMP_EFFICIENCY",
    "THERMAL",
    "MODELOCK_DEGRADATION",
    "MEASUREMENT_CHAIN",
)

#: 与 protocol/input_output_contract.json 一致
SUBSYSTEMS: tuple[str, ...] = ("system", "oscillator", "pump")
RISK_LEVELS: tuple[str, ...] = ("NORMAL", "WATCH", "ALERT", "UNAVAILABLE")

#: 项目自带知识库目录（从发榜方数据包固定版本拷贝，离线可用）
KNOWLEDGE_DIR = Path(__file__).resolve().parent.parent / "knowledge"


@dataclass(frozen=True)
class Params:
    """一次判定用到的全部常数。默认值 = 声明配置 + 手册给出的故障物理规律。"""

    # ---------- 光-泵浦转换关系（发榜方声明的开发配置） ----------
    transfer_slope: float = 0.15
    transfer_offset_W: float = 2.0
    osc_floor_W: float = 0.05

    # ---------- 健康度归一化尺度（0 分位→0，满量程→1） ----------
    pump_loss_scale: float = 0.22
    osc_loss_scale: float = 0.28
    temp_margin_C: float = 2.0        # 基线中位数 + 余量 = 关注起点
    temp_scale_C: float = 12.0
    rms_scale_pct: float = 2.4
    lock_scale_s: float = 130.0
    current_scale_A: float = 0.5
    fwhm_scale_frac: float = 0.15     # 谱宽相对收窄 15% 记满量程

    # ---------- 健康分级 ----------
    alert_q: float = 0.65
    watch_q: float = 0.25

    # ---------- 异常 / 预警（投票门控） ----------
    warn_q: float = 0.25
    anomaly_q: float = 0.25
    vote_window: int = 5
    vote_need: int = 3
    cooldown_min: int = 30

    # ---------- 基线估计 ----------
    warmup_min: int = 480             # 首个运行日的有效分钟数
    warmup_min_samples: int = 120     # 少于该样本数则退回内置常数

    # ---------- 诊断（原因后验） ----------
    cause_halflife_min: float = 20.0  # 原因得分 EMA 半衰期
    cause_top_k: int = 3
    cause_floor: float = 0.01         # 低于该得分不参与排序
    jump_osc_W: float = 0.05          # 判"物理不连贯跳变"的单分钟门限
    jump_pump_W: float = 0.05

    # ---------- 知识库 ----------
    spare_max: int = 3
    evidence_max: int = 6

    def to_dict(self) -> dict:
        return asdict(self)

    def with_overrides(self, overrides: dict) -> "Params":
        """返回覆盖了已知字段的新 Params；未知键直接报错，避免静默拼错参数名。"""
        known = {f.name for f in fields(self)}
        unknown = sorted(set(overrides) - known)
        if unknown:
            raise ValueError(f"未知参数：{unknown}")
        return replace(self, **overrides)

    @classmethod
    def load(cls, path: str | Path | None) -> "Params":
        if path is None:
            return cls()
        text = Path(path).read_text(encoding="utf-8")
        return cls().with_overrides(json.loads(text))


#: 内置各原因的先验候选顺序（仅在完全无量纲证据时兜底，正常不应触发）
DEFAULT_PRIOR: tuple[str, ...] = ("ALIGNMENT", "CONTAMINATION", "MEASUREMENT_CHAIN")

#: 故障模式知识：故障段判定所需的最小覆盖（验收 R10）
REQUIRED_FAULT_TYPES = 5
REQUIRED_SPARE_LINKS = 10
