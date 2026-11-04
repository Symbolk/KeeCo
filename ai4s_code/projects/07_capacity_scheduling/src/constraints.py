# -*- coding: utf-8 -*-
"""F-03 硬约束注入：规则注册表（rule_id 与形式化说明的唯一权威来源）。

求解器在编码时按本表注入约束；校验器按同一 rule_id 输出违反记录，
保证两边口径一致。rule_id 命名稳定，写进输出契约 verification.rule_version。
"""
from __future__ import annotations

RULES: dict[str, str] = {
    # 工序先后：同订单相邻工序 start(j) >= end(i)
    "PRECEDENCE": "同订单工序按 seq 先后不重叠且顺序正确",
    # 设备能力：工序只能落在 eligible_machines 内
    "MACHINE_CAP": "工序必须分配到其可选设备集",
    # 设备互斥/产能：单设备同时刻占用数 <= parallelism
    "MACHINE_OVERLAP": "同一设备同一时刻任务数不超过并行度",
    # 换型时间：同设备相邻任务模具/工装不同需留 setup
    "SETUP_TIME": "同设备相邻异模/异工装任务之间必须留出换型时间",
    # 生产日历：任务开工在班内且有效工时与标准工时一致
    "CALENDAR_FIT": "任务开工必须落在设备可用班次窗口内且有效工时符合标准",
    # 镀槽批处理（官方 H5）：单槽单批 ≤120 件
    "PLATE_BATCH": "镀槽单批不得超过 120 件（同一批次同镀层）",
    # 交期规则（官方 H8）：P0 红线单不得延期
    "DUE_RULE": "P0 红线单不得延期（P1/P2 允许 ≤2 工作日延期）",
    # 模具互斥：同一模具任一时刻仅一台设备占用
    "MOLD_MUTEX": "同一模具任意时刻只能被一个任务占用",
    # 模具维修窗：模具不可用窗内不得占用
    "MOLD_BLACKOUT": "模具维修/不可用窗内不得排产使用该模具的任务",
    # 物料：不早于 release_min
    "RELEASE": "首道工序不得早于物料到达时间",
    # 每道工序恰好排一次
    "MISSING_OP": "数据集中每道工序必须被排产恰好一次",
    "DUPLICATE_OP": "同一工序不得重复排产",
    # 交期硬约束（默认软；订单可声明 hard_due=true 启用）
    "HARD_DUE": "硬交期订单完工时间不得超过交期",
}

ALL_RULE_IDS = tuple(RULES.keys())
