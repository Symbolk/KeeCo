"""集中配置：列白名单、标签列、设备清单、风险映射与模型超参数。

设计原则
--------
1. **列白名单**：只有 19 个物理量特征列允许进入模型；10 个标签列在
   :func:`steel_diag.dataset.load_dataset` 中被显式拦截，并有断言兜底。
2. **口径唯一**：严重度→风险→优先级只在本文件定义一次，避免多处漂移。
3. 本文件不含任何数据读取逻辑。
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, fields, replace

MODEL_VERSION = "steel-team-v1.0"

#: 6 类设备（与 xlsx 的 sheet 名一致）
DEVICES: tuple[str, ...] = (
    "主轧机电机",
    "主减速机_齿轮箱",
    "冷却水循环泵",
    "加热炉助燃风机",
    "高压除鳞泵",
    "连铸机扇形段驱动电机",
)

#: 允许入模的 19 个物理量列（F-01 列白名单）
RAW_FEATURES: tuple[str, ...] = (
    "转速(rpm)",
    "转频(Hz)",
    "电机电流(A)",
    "X向振动(mm/s)",
    "Y向振动(mm/s)",
    "最大振动(mm/s)",
    "振动均方根",
    "驱动端轴承温度(°C)",
    "非驱动端轴承温度(°C)",
    "包络谱峰值(g)",
    "BPFO幅值(g)",
    "BPFI幅值(g)",
    "BSF幅值(g)",
    "啮合频率幅值(g)",
    "1X转频幅值(mm/s)",
    "BPFO频率(Hz)",
    "BPFI频率(Hz)",
    "BSF频率(Hz)",
    "啮合频率(Hz)",
)

#: 严禁入模的 10 个标签/结论列（F-01）
LABEL_COLUMNS: tuple[str, ...] = (
    "设备状态",
    "故障类型",
    "故障严重度",
    "故障位置",
    "诊断置信度",
    "频谱描述",
    "根因分析",
    "建议措施",
    "优先级",
    "影响程度",
)

#: 元数据列（不参与建模，也不属于标签）
META_COLUMNS: tuple[str, ...] = (
    "记录编号",
    "设备编号",
    "设备类别",
    "采集时间",
    "数据集划分",
)

#: 工程化衍生特征（F-03），全部由白名单列计算
DERIVED_FEATURES: tuple[str, ...] = (
    "1X占比",
    "包络能量比",
    "BPFO相对",
    "BPFI相对",
    "BSF相对",
    "啮合占比",
    "温差",
    "温升归一",
    "电流转速比",
    "振动裕度",
    "转频归一",
)

#: 每个特征的数值变换：log1p 用于幅值类（右偏），其余保持线性
LOG1P_FEATURES: frozenset[str] = frozenset(
    {
        "电机电流(A)",
        "X向振动(mm/s)",
        "Y向振动(mm/s)",
        "最大振动(mm/s)",
        "振动均方根",
        "包络谱峰值(g)",
        "BPFO幅值(g)",
        "BPFI幅值(g)",
        "BSF幅值(g)",
        "啮合频率幅值(g)",
        "1X转频幅值(mm/s)",
        "1X占比",
        "包络能量比",
        "BPFO相对",
        "BPFI相对",
        "BSF相对",
        "啮合占比",
        "电流转速比",
        "振动裕度",
    }
)

#: 严重度 → 风险等级（验收：严重度与风险必须严格一致）
SEVERITY_TO_RISK: dict[int, str] = {1: "正常", 2: "预警", 3: "报警", 4: "报警", 5: "危险"}

#: 风险等级 → 处理优先级
RISK_TO_PRIORITY: dict[str, str] = {"正常": "P3", "预警": "P2", "报警": "P1", "危险": "P0"}

#: 风险等级顺序（由轻到重）
RISK_LEVELS: tuple[str, ...] = ("正常", "预警", "报警", "危险")
SEVERITY_LEVELS: tuple[int, ...] = (1, 2, 3, 4, 5)

#: 无故障时的类型标签
NORMAL_LABEL = "正常"
#: 数据集中用于表示“无位置”的占位符
NO_LOCATION = "-"


@dataclass(frozen=True)
class Params:
    """训练与推理共用的超参数。"""

    # ---------- 朴素贝叶斯 ----------
    var_floor_frac: float = 0.01     # 方差下限 = 该比例 × 全局方差，防零方差爆炸
    var_floor_abs: float = 1e-6
    # ---------- 检测阈值（按正常样本误报目标反解） ----------
    max_false_positive_rate: float = 0.08
    detect_threshold: float = 0.5
    # ---------- 输出 ----------
    root_cause_top_k: int = 3
    evidence_min: int = 3
    evidence_max: int = 6
    # ---------- 交叉验证 ----------
    folds: int = 5
    seed: int = 20260314

    def to_dict(self) -> dict:
        return asdict(self)

    def with_overrides(self, overrides: dict) -> "Params":
        known = {f.name for f in fields(self)}
        unknown = sorted(set(overrides) - known)
        if unknown:
            raise ValueError(f"未知参数：{unknown}")
        return replace(self, **overrides)


#: 验收门槛（来自开发文档第 10 节）
ACCEPTANCE = {
    "normal_false_positive_rate_max": 0.10,
    "type_macro_f1_min": 0.70,
    "root_cause_top3_min": 0.75,
    "severity_mae_max": 0.60,
    "evidence_completeness_min": 1.00,
}

__all__ = [
    "MODEL_VERSION",
    "DEVICES",
    "RAW_FEATURES",
    "LABEL_COLUMNS",
    "META_COLUMNS",
    "DERIVED_FEATURES",
    "LOG1P_FEATURES",
    "SEVERITY_TO_RISK",
    "RISK_TO_PRIORITY",
    "RISK_LEVELS",
    "SEVERITY_LEVELS",
    "NORMAL_LABEL",
    "NO_LOCATION",
    "Params",
    "ACCEPTANCE",
]
