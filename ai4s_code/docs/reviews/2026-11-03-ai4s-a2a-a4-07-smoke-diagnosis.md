# 07_capacity_scheduling smoke 失败诊断（A4）

- 日期：2026-11-03
- 范围：仅诊断 `tests/test_smoke.py::test_all_events_replan` 在 E1 上的失败；只读源码与 fixtures，未修改项目内任何实现 / 测试 / 数据文件。
- 环境：Windows 本机 Python 3.14.7（目标基线 3.8.10，本机未安装）。

## 1. 复现

命令（项目根 `D:\yingyong\KeeCo\ai4s_code\projects\07_capacity_scheduling`）：

```
python -m unittest tests.test_smoke.TestSmoke.test_all_events_replan -v
```

两次独立运行结果一致（确定性复现）：

```
AssertionError: 0.262036 not less than or equal to 0.2 : E1 变更工序占比超限
  File "tests\test_smoke.py", line 126, in test_all_events_replan
    self.assertLessEqual(r["changed_ratio_total"], config.MAX_CHANGED_RATIO, ...)
Ran 1 test in 81.957s / 81.793s
FAILED (failures=1)
```

断言位置：`tests/test_smoke.py:126`；阈值来源 `config.py:55` `MAX_CHANGED_RATIO = 0.20`。E1 = `urgent_order_insert`，`occurred_at=4800`，新增 112 道插单工序。

## 2. 数值链路定位（探针证据）

探针仅 `import` 项目源码并包装 `solve` / `_changed` 做打印，输出（本机实跑）：

```
RANDOM_SEED=20261022 LNS_MAX_ITER=3000 SOLVER_TIME_LIMIT_S=20.0 REPLAN_SOLVER_TIME_LIMIT_S=60.0
[initial solve] rule=lns iterations=464 wall_s=20.01  obj=244384.0
[initial solve] rule=lns iterations=489 wall_s=20.016 obj=244311.6   （另一次运行）
=== E1 ===
[_changed] changed=0   total_ratio=0.0        plan_size=1267   # L1 局部修复：0 变更但有违反
[solve #1] time_limit=60 max_iter=None change_cap=0.2 fixed_ops=133
           -> rule=spt iterations=2044 wall_s=60.013 obj=295161.0   # L2：撞 60s 墙钟
[_changed] changed=332  total_ratio=0.262036  plan_size=1267   # L2 最终
[solve #2] time_limit=60 max_iter=None fixed_ops=1155
           -> rule=edd!noguard iterations=0 wall_s=1.716            # L2-restricted：护栏失败兜底
[_changed] changed=0   total_ratio=0.0                              # L2-restricted
=== E1 result: strategy=L2 success=False changed_ratio_total=0.262036 frozen_count=133 violations=0 ===
```

占比口径核对：

- `src/replanner.py:64-66` `_changed`：`changed_ratio_total = len(changed) / len(plan)`，`round(..., 6)`。
- 本机值：332 / 1267 = 0.262036306… → 0.262036。精确整数除法，无浮点舍入争议。
- 旧产物 `out/replan_E1.json`（基线环境生成）：`changed_ratio_total=0.157853` = 200 / 1267（200/1267=0.1578532），同分母、分子 200 vs 332。

择优链：L1（有违反）→ L2（无违反但占比超）→ L2-restricted（无变更但 P0 护栏失败 `edd!noguard`）→ `rank`（`src/replanner.py:199-207`）选出 L2，`success=False`。

## 3. 根因

**不是 Python 3.8 vs 3.14 的浮点 / 随机数差异。** 逐项排除：

- 唯一随机源：`src/solver.py:287` `rng = random.Random(config.RANDOM_SEED)`，种子 20261022 固定。CPython `random.Random` 的 MT19937 与 `random()/sample()` 变换跨版本稳定，文档承诺同种子同序列；3.8 → 3.14 不改变。
- 全 src grep：无 `numpy`、无 `os.urandom`、无未固定种子；排产算术全部为整数分钟。
- 占比为精确整数除法，比较符为 `<=`（`test_smoke.py:126`），无 `round` 跨版本行为差异。

**真正根因：LNS「迭代次数硬上限为主、墙钟限时为兜底」的设计在默认预算下被墙钟抢先触达，最终计划对机器速度敏感，跨环境不可复现。** 证据：

1. `src/solver.py:358-360`：LNS 循环每迭代检查 `time.monotonic() - t0 > limit: break`。
2. 初始排产（`setUpClass`）默认预算 20s：本机两次探针 iterations=464 / 489、obj=244384 / 244311、makespan=46816 / 46728 —— **同一台机器、同一代码、同一种子，两次运行的 plan_before 都因墙钟噪声不同**。
3. 旧产物 `out/schedule_result.json`：`rule=family, iterations=0, wall_s=21.84` —— 基线环境上 12 条 SGS 候选规则吃满 20s，LNS 零迭代，初始计划（obj=342973）与本机 LNS 改进后的计划（obj≈244300）根本不同。E1 的重排输入 `plan_before` 因此跨环境分叉。
4. E1 的 L2 solve：本机 iterations=2044 < 3000、wall_s=60.013，撞 60s 墙钟；旧产物 `out/replan_E1.json` wall_s=60.569 同样撞墙，但落在 changed=200 的解（15.8%）。同一种子下，「60s 内完成多少次迭代」由机器速度决定，迭代轨迹不同 → best_plan 不同 → changed 数 200 vs 332。

补充：测试作者已意识到该问题 —— `test_deterministic`（`test_smoke.py:110-119`）显式传 `max_iter=20, time_limit_s=900.0`，让迭代先于墙钟触达。但 `test_all_events_replan` 走 `replan()` 默认预算（`max_iter=None`→3000、60s 墙钟），未做同样隔离。

## 4. 3.8 基线上的预期结论

本机无法运行 Python 3.8.10，推断依据：

- 同一种子的 RNG 序列与 IEEE-754 双精在 3.8 / 3.14 逐位一致；「相同迭代次数 → 相同中间态与最终计划」成立。
- 因此跨环境差异只可能来自「墙钟预算内完成的迭代数」与「SGS 候选池耗时占比」，由 CPU 速度 / 负载决定，不由 Python 版本决定。
- 旧 `out/` 产物即基线环境（≈3.8）真实运行结果：E1 `changed_ratio_total=0.157853`、`success=true`。可推断在 3.8 基线机器上该用例通过；但该通过值同样依赖那台机器的墙钟切位，不是数学保证 —— 同一基线环境在负载变化时也可能漂移。

结论：3.8 基线预期通过（与旧产物一致），但这是「墙钟切位恰好落在 ≤20% 的解」的偶然通过，而非设计上的稳定通过。

## 5. 候选修复（供 07 负责人决策，本次未实施）

| # | 方案 | 影响面 |
|---|------|--------|
| 1 | 测试侧固定迭代数：测试中把 `config.LNS_MAX_ITER` 调小（如 200）并把 `time_limit_s` 放大到足够大，使迭代先于墙钟触达（沿用 `test_deterministic` 既有做法） | 仅测试；不改生产行为；成本最低，推荐 |
| 2 | 生产侧给 `solve()` / `replan()` 暴露 `max_iter` 透传参数，测试显式传固定值 | API 增加可选参数，向后兼容；推荐与 1 组合 |
| 3 | 求解器侧修 L2-restricted：本机它已产出 changed=0，但因新增 P0 插单订单触发 P0 护栏失败（`edd!noguard`）落选；评估把新增 P0 订单单独先排、或放宽该级护栏口径 | 改变求解行为，需全量回归 10 事件与官方 S6 指标 |
| 4 | 调阈值 / 改断言口径（0.262 vs 0.2 差 6.2pp） | 掩盖墙钟依赖，不建议 |
| 5 | 把 `setUpClass` 的初始计划序列化锚定 | 增加测试脆性，不推荐 |

## 6. 对 A2A 无影响（代码级证据）

- `tests/test_smoke.py:18-28` import 清单：`config` + `src.baseline/calendar/events/explainer/metrics/models/ontology/replanner/solver/validator`。**无 `serve`、无 `agentkit.a2a`、无 `http.server`**。
- A2A 测试是独立文件 `tests/test_a2a.py`，它 import `serve` 与 `agentkit.a2a`、起 `ThreadingHTTPServer` 并真轮询任务终态 —— 与本用例无共享代码路径。
- E1 路径：`solve()` → `replanner.replan()` → `_changed()`，全部在 `src/` 内；`serve.py` 的 `/replan` 仅是对 `replanner.replan()` 的 HTTP 薄封装，不引入新逻辑。本次未触碰 `serve.py` / `agentkit/` / `test_a2a.py`。

## 附录

- 探针脚本与运行日志写于系统临时目录（`%TEMP%\a4_probe.py` 等），诊断结束已清理；项目目录内无新增、无修改。
- 关键引用：`src/solver.py:287,358-360`；`src/replanner.py:48-66,146-184,199-210`；`config.py:44-55`；`tests/test_smoke.py:110-128`。
