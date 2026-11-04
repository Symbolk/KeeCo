# -*- coding: utf-8 -*-
"""赛道 05 · 股权投资被投企业估值辅助智能体 —— 全局唯一口径。

所有阈值、权重、口径集中在此，推理链路不得从别处读取硬编码常量。
本模块不含任何标的答案；仅含方法与参数。
"""
import os

# ---------------- 路径 ----------------
PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(PROJECT_DIR, "out")
REPORT_DIR = os.path.join(PROJECT_DIR, "reports")
DEFAULT_DATA_ROOT = os.path.join(
    os.path.dirname(os.path.dirname(PROJECT_DIR)),
    "股权投资被投企业估值辅助智能体(1)",
)
DATA_ROOT = os.environ.get("VAL_DATA_ROOT", DEFAULT_DATA_ROOT)

# ---------------- 口径 ----------------
BASE_UNIT = "万元"          # 统一以万元为计算单位
UNIT_SCALE = {"元": 0.0001, "万元": 1.0, "亿元": 10000.0}
# 未声明单位时按量级反推（万元口径下 >1000 万元即为“元”）
UNIT_GUESS_THRESHOLD = 1e7
MONEY_TOLERANCE = 0.005     # 勾稽校验相对容差（0.5%）
ROUND_DIGITS = 2

# ---------------- F-02 科目映射 ----------------
# 标准科目 -> 候选标签（去空格、去“其中/加/减/：”后精确匹配；顺序即优先级）
ACCOUNT_ALIASES = {
    "revenue": ["营业收入", "营业总收入", "主营业务收入"],
    "cost": ["营业成本", "营业总成本", "主营业务成本"],
    "net_profit": ["净利润", "归属于母公司所有者的净利润", "归属于母公司股东的净利润"],
    "total_assets": ["资产总计", "资产合计"],
    "total_liabilities": ["负债合计", "负债总计"],
    "equity_parent": ["归属于母公司所有者权益合计", "归属于母公司股东权益合计", "归属于母公司所有者权益"],
    "equity_total": ["所有者权益合计", "股东权益合计", "所有者权益(或股东权益)合计", "所有者权益（或股东权益）合计"],
    "equity": [],   # 兼容键，装载后由 equity_parent 优先、equity_total 兜底补齐
    "minority_equity": ["少数股东权益"],
    "long_term_investment": ["长期股权投资"],
    "investment_property": ["投资性房地产"],
    "other_noncurrent_financial": ["其他非流动金融资产"],
    "other_equity_investment": ["其他权益工具投资"],
    "receivables": ["应收账款"],
    "inventory": ["存货"],
    "current_assets": ["流动资产合计"],
    "non_current_assets": ["非流动资产合计"],
    "current_liabilities": ["流动负债合计"],
    "non_current_liabilities": ["非流动负债合计"],
    "short_loan": ["短期借款"],
    "long_loan": ["长期借款"],
    "bond_payable": ["应付债券"],
    "undistributed_profit": ["未分配利润"],
    "paid_in_capital": ["实收资本", "股本"],
    "total_profit": ["利润总额", "利润总额(亏损总额以“-”号填列)"],
    "interest_expense": ["利息费用", "其中：利息费用"],
    "sales_expense": ["销售费用"],
    "admin_expense": ["管理费用"],
    "rd_expense": ["研发费用"],
    "finance_expense": ["财务费用"],
    "operating_cf": ["经营活动产生的现金流量净额"],
    "closing_cash": ["期末现金及现金等价物余额", "六、期末现金及现金等价物余额"],
    "minority_equity": ["少数股东权益"],
}
# 需要人工确认的映射：若同名科目出现多行（如母公司/合并、期末/期初），记录候选供确认
MANUAL_CONFIRM_ACCOUNTS = ["net_profit", "equity", "revenue"]
# 流量科目（区间口径）：不应落在“YYYY-MM-DD”时点期间上；其余按存量科目处理
FLOW_ACCOUNTS = ["revenue", "cost", "net_profit", "total_profit", "interest_expense",
                 "sales_expense", "admin_expense", "rd_expense", "finance_expense",
                 "operating_cf"]

# 报表工作表识别
SHEET_PATTERNS = {
    "balance": ["资产负债表", "资产负债表(审定数)", "资产负债表（审定数）", "合并01表", "合并资产负债表"],
    "income": ["利润表", "合并02表", "合并利润表", "损益表"],
    "cashflow": ["现金流量表", "合并03表", "合并现金流量表"],
    "combined": ["财务报表"],
}
# 历史底稿工作表识别
HIST_SHEETS = {
    "calc": ["01股权测算表"],
    "correction": ["02修正系数"],
    "multiples": ["03价值比率乘数-可比公司"],
    "selection": ["05-可比公司-选择"],
    "discount": ["06流动性折扣"],
}
HIST_CALC_PREFIX = "01股权测算表"     # 兼容 “01股权测算表（EVS）/（绩效指标）”
HIST_SURPLUS = "溢余资产和负债"

# 单位识别
UNIT_PATTERNS = [("亿元", "亿元"), ("万元", "万元"), ("元", "元")]

# ---------------- F-03 勾稽校验 ----------------
CHECK_RULES = [
    ("asset=liab+equity", "资产总计 = 负债合计 + 所有者权益合计"),
    ("profit_to_retained", "净利润与未分配利润变动方向/量级一致"),
    ("cash_to_balance", "现金流量表期末现金 ≈ 资产负债表货币资金"),
    ("period_consistency", "三表报告期一致"),
    ("anomaly_scan", "同比突变/负值/关键科目缺失"),
]
ANOMALY_GROWTH = 0.5        # 营收同比变动超过 50% 记为异常
ANOMALY_JUMP = 3.0          # 单项科目同比超过 300% 记为异常

# ---------------- F-05 可比公司筛选 ----------------
COMP_RULES = {
    "max_candidates": 200,
    "min_listed_years": 3.0,          # 上市满 3 年
    "size_low": 0.3,                  # 营收规模 0.3~3 倍
    "size_high": 3.0,
    "size_low_relaxed": 0.05,         # 严格口径下不足 2 家时的放宽区间
    "size_high_relaxed": 30.0,
    "growth_diff_max": 0.30,          # 营收增速差 ≤ 30 个百分点
    "growth_diff_max_relaxed": 5.0,
    "profit_years": 3,                # 近 3 年净利润
    "allow_loss_with_flag": True,     # 允许亏损但标记
    "pb_max": 30.0,                   # 极端估值剔除（MAD 另行剔除）
    "pe_max": 100.0,
    "ps_max": 20.0,
    "ev_ebitda_max": 60.0,
    "mad_k": 3.0,                     # MAD 异常值剔除倍数
    "keyword_min_hits": 1,            # 经营范围至少命中 1 个行业关键词
    "similarity_min": 0.05,           # 关键词加权相似度下限
    "max_included": 8,                # 入选上限
}
# 行业关键词库（仅用于文本相似度判断，不含任何标的答案）
INDUSTRY_KEYWORDS = [
    "混凝土", "水泥", "熟料", "管桩", "砂浆", "骨料", "建材", "建筑材料",
    "玻璃", "玻纤", "纤维", "陶瓷", "耐火", "防水", "涂料", "石材", "石膏",
    "钢铁", "有色", "化工", "机械", "设备", "电子", "软件", "信息", "环保",
    "新能源", "光伏", "医药", "医疗", "食品", "农业", "物流", "贸易", "房地产",
    "建筑", "工程", "施工", "租赁", "投资", "基金管理", "保险", "金融",
    # 半导体与电子
    "半导体", "集成电路", "芯片", "晶圆", "封装", "测试", "电子元器件", "元器件",
    "传感器", "光电子", "显示器", "面板",
    # 电力与电气
    "输变电", "电力", "电气", "开关", "变压器", "电线电缆", "电力设备", "发电",
    "供热", "燃气", "供水", "电网", "运维", "电源",
    # 航空与装备
    "航空", "航空器", "无人机", "飞机", "航天", "轨道交通", "船舶",
    # 新能源
    "电池", "储能", "风电", "核电", "氢能", "生物质",
    # 医疗与其他制造
    "医疗器械", "生物", "制药", "稀土", "稀土矿", "冶金", "材料", "白酒",
    "酿酒", "水泥制品", "砼", "建设工程", "公路", "养护", "通信", "计算机",
    "自动化", "仪器仪表",
]

# ---------------- F-06 乘数修正 ----------------
# 指标 -> (类别, 取值方式, 权重)
CORRECTION_INDICATORS = {
    "gross_margin": ("盈利能力", "pct", 1.0),
    "roa": ("盈利能力", "pct", 1.0),
    "ar_turnover": ("周转能力", "times", 1.0),
    "inventory_turnover": ("周转能力", "times", 1.0),
    "current_asset_turnover": ("周转能力", "times", 1.0),
    "debt_ratio": ("偿债能力", "pct", 1.0),
    "quick_ratio": ("偿债能力", "pct", 1.0),
    "revenue_growth": ("成长能力", "pct", 1.0),
}
CATEGORY_WEIGHTS = {"盈利能力": 0.25, "周转能力": 0.25, "偿债能力": 0.25, "成长能力": 0.25}
CORRECTION_BASE = 100.0
CORRECTION_SPACING = 5.0     # 与历史底稿“标准100/间距5”一致
CORRECTION_STEP = 5.0
SCORE_LOW, SCORE_HIGH = 95.0, 105.0   # 测算过程展示用截断
MULTIPLE_METHODS = ["PB", "PE", "PS", "EV_EBITDA"]

# ---------------- F-07 折扣/调整 ----------------
DLOM_FALLBACK = 0.0775        # 无交易案例数据时的行业经验值（需人工校准）
DLOC_DEFAULT = 0.0            # 少数股权，不适用控股权溢价
# 行业非流动性折扣表：按标的经营范围关键词匹配行业行（证监会行业口径）
DLOM_INDUSTRY_RULES = [
    ("电子制造业", ["半导体", "集成电路", "芯片", "电子", "元器件", "晶圆", "封装",
                    "测试", "传感器", "光电子"]),
    ("机械、设备、仪表制造业", ["机械", "设备", "仪表", "装备", "无人机", "航空器",
                              "航空", "自动化", "机器人"]),
    ("医药、生物制品", ["医药", "医疗", "生物", "制药", "药品"]),
    ("信息技术业", ["软件", "信息技术", "通信", "计算机", "互联网", "数据"]),
    ("电力、热力、煤气、水的生产和供应业", ["电力", "发电", "供热", "燃气", "供水",
                                        "输变电", "电气", "电网"]),
    ("建筑业", ["建筑", "工程", "施工", "安装", "装饰"]),
    ("金属、非金属制造业", ["水泥", "混凝土", "建材", "钢铁", "有色", "金属", "材料",
                         "玻璃", "陶瓷", "耐火", "管桩", "稀土"]),
    ("房地产业", ["房地产", "置业", "物业"]),
    ("批发和零售贸易", ["贸易", "批发", "零售", "商贸"]),
    ("交通运输、仓储业", ["物流", "运输", "仓储", "货运"]),
    ("采掘业", ["采矿", "矿业", "采掘", "矿山"]),
    ("社会服务业", ["服务", "租赁", "商务", "旅游", "酒店"]),
]
NON_OPERATING_ACCOUNTS = ["long_term_investment", "other_noncurrent_financial",
                          "investment_property", "other_equity_investment"]

# ---------------- F-08 估值 ----------------
# PB 为股权价值主方法（与历史底稿一致）；PE 仅作盈利标的的敏感性参考，
# 权重默认 0，评估师可按需调整。EV/EBITDA 因资料未披露折旧摊销不可用。
METHOD_WEIGHTS = {"PB": 1.0, "PE": 0.0, "EV_EBITDA": 0.0, "PS": 0.0}
RANGE_LOW_Q = 0.25
RANGE_HIGH_Q = 0.75
MIN_COMPARABLES = 2           # 少于 2 家不构成市场法结论

# ---------------- F-11 批量 ----------------
BATCH_WORKERS = 4
BATCH_TIMEOUT_SEC = 120

# ---------------- 人机边界声明 ----------------
HUMAN_BOUNDARY = (
    "本底稿为智能体生成的初步估值意见，不含盖章结论；商业判断、参数校准、"
    "合规校验与最终结论须由具备资质的资产评估师完成。"
)
