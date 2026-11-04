# AI4S 九智能体 A2A 接入 · 剩余待补项实现清单

日期：2026-11-03。状态：**A 档 8 项已实施完毕（2026-11-03），A1–A8 结果与证据见文末「A 档实施结果」附录；B/C 档待前置条件或用户决策**。
依据：`docs/reviews/2026-11-03-ai4s-plugin-a2a-acceptance.md`（E 阶段隔离验收）与
`docs/plans/2026-11-03-ai4s-projects-plugin-a2a-admission.md`（方案）。

## 一、现状总述（已交付 / 未完成边界）

- 已交付并验收通过：B（AI4S A2A 适配层 9/9）、C（KeeCo ai4s 插件 9 装配点）、D（目录关联/授权链/审计账本）。
  验收 `passed=true / cleaned=true / errors=[]`，证据 `.local/ai4s-e-run/report.json`。
- 共性未过门槛（9 个都一样）：① layer 4 真实模型会话级联调未验证；② 本地 dev 栈 8080/4310 未探测通过。
- 逐项目缺口与 3 项待决缺陷见验收报告"未验证清单"与"发现的缺陷/待决项"。

## 二、待补项总览（按可否继续完善分档）

| 档位 | 含义 | 条数 |
|---|---|---|
| A | 我可直接继续完善（当前环境即可动手，无需外部条件） | 8 |
| B | 我可继续完善，但需前置条件（数据/环境/授权） | 8 |
| C | 需用户决策后才能动（产品语义/范围决策） | 4 |

---

## A 档 · 我可直接继续完善（无需外部前置条件）

### A1. 09 补齐 `--port` 命令行参数支持
- 位置：`ai4s_code/projects/09_karyotype/serve.py`（main() 目前读 `config.SERVE_PORT=18009`，不解析端口覆盖；其余 8 个服务已支持，02 为位置参数）。
- 实施：对齐 8 个服务的参数解析（argparse `--port`），默认仍 18009。
- 验收：`python serve.py --port 18019` 后监听 18019；A2A 卡片/互操作不变；默认端口行为不变。

### A2. AI4S 服务鉴权与绑定硬化（零鉴权收敛）
- 位置：`02_steel_fault_diagnosis/serve.py`、`04_market_regulation_agent/serve.py`、`07_capacity_scheduling/serve.py`，及共享 `agentkit/a2a.py` 的鉴权钩子。
- 实施：serve.py 默认仅绑定 `127.0.0.1`（不再 0.0.0.0）；支持可选 token 鉴权（KeeCo setup 的 api-key/token 通道对齐）；未带 token 请求返回 401，带 token 正常。
- 注意：保持零第三方依赖（stdlib `http.server` + 自校验），不破坏 python 3.8 兼容。
- 验收：无 token 401、有 token 通过、agent-card 与 SendMessage 互操作不变；仅回环监听。

### A3. 01 真实遥测数据核查与复跑准备
- 现状：验收用 300 行合成遥测 CSV；真实数据是否在本机未确认。
- 实施：先核查 `01_laser_health_monitor/`（knowledge/、tests/、README 数据路径）与本机是否存在真实遥测数据；存在则直接用真实数据跑 A2A 正向链路替换合成输入；不存在则转入 B3 并给出数据接入步骤。
- 验收：真实数据输入→completed→健康分 JSON 与项目口径一致。

### A4. 07 既有 smoke 失败诊断（不改实现，出诊断报告）
- 现状：`test_all_events_replan` 失败（E1 变更占比 0.262>0.2），smoke 不 import serve，非 A2A 引入，疑似 Python 3.14 数值差异。
- 实施：本机 3.14 复现→定位数值差异来源（排产算法/变更占比口径）→给出 3.8 基线下的预期结论与候选修复建议，供 07 负责人决策。
- 验收：诊断报告含复现步骤、根因定位、候选修复、对 A2A 无影响说明。

### A5. 远端/数据接入脚本与步骤准备（写脚本不需要数据）
- 内容：为 06 官方 30 包、03 正式语料、05 真实资料根、08 官方 STEP 各准备一份"接入+正向复跑"脚本与执行步骤（含数据路径映射 `d:\lel_work` ↔ `/data/ai4s_code`、fixtures 构建、A2A 复跑命令），供远端/数据就绪后直接执行。
- 位置：`scripts/acceptance/` 下新增或扩展；步骤写进各自 README 或清单附录。
- 验收：脚本在数据就绪环境下可一次跑通并产出 A2A completed + 结果 JSON。

### A6. 打包隔离核查：推理禁读 fixtures 边界
- 现状：方案风险项"推理禁读 fixtures/ground_truth.json 需打包隔离"，B 阶段未单独核验。
- 实施：核查 9 个 serve.py 的输入路径解析，确保服务进程不可读 `fixtures/ground_truth.json`（路径白名单/输入校验），不破坏竞赛硬约束。
- 验收：构造指向 ground_truth.json 的恶意输入被拒绝/明确报错；正常输入不受影响。

### A7. 验收基础设施收尾
- 现状：`scripts/acceptance/ai4s-plugin-a2a-real.mjs` 已登记 README；layer 4 无入口骨架。
- 实施：给验收入口预留 `--session` 模式骨架（layer 4 会话级联调入口，实际执行待 B1 条件）；本清单文档入库。
- 验收：骨架可解析参数、无模型时明确标未验证，不误报通过。

### A8. 09 SDPC 选项分析（决策支撑材料，不实施）
- 内容：输出 SDPC 支持的两条路线对比（①维持不支持，BMP/PNG 通道交付；②为 09 单独放宽零依赖约束：Docker 镜像内置 libde265+numpy 或独立解码服务），含依赖矛盾、竞赛约束影响、工作量与风险。
- 验收：材料完整、可直接支撑 C2 决策。

---

## B 档 · 我可继续完善，但需前置条件

### B1. layer 4 真实模型会话级联调（9 个通用）
- 前置：桌面宿主 + 已授权模型网关可用（`ACCEPTANCE_MODEL_ID`，如 `sophnet/qwen3.7-max`），允许在验收环境发生真实模型计量调用。
- 内容：验证"用户会话→模型→external.run 工具→9 个 ai4s 之一→结果回传+审计账本+授权 scope mint"编排链路；同时闭环验收报告缺陷 2（授权通过路径：`authorization-required`→effective `available`）。
- 验收：逐项标通过/不支持/未验证；报告 `passed/cleaned/realModel` 字段；不 mock、不注入凭据。

### B2. 本地 dev 栈 8080/4310 验证（9 个通用）
- 前置：桌面宿主上下文（8080 Nginx ingress 由桌面宿主管理；需在用户桌面会话中运行）。
- 内容：`npm run dev`（build:server + `tsx scripts/dev.ts`）正常启动后，核验 8080 页面源码、4310 API、5173 Vite 与 9 个 ai4s provider 装配。
- 验收：8080 可访问、API 探测通过、9 个 provider 在 `/api/v1/external-agents` 可见。

### B3. 01 真实遥测数据复跑执行
- 前置：真实遥测数据源（远端 `/data/opc赛事` 对应文件夹，或用户提供）。
- 内容：A3 确认本机无数据后，按接入步骤获取数据并复跑正向链路。

### B4. 03 正式语料接入与正向复跑
- 前置：官方语料（远端数据文件夹或用户提供）。
- 内容：替换临时最小语料，跑 veri_chain 真实研判；消除既有 2 个样例集缺失 error。
- 验收：A2A completed + 研判结果与项目口径一致；`test_smoke.py` 全绿。

### B5. 05 真实资料根与正向链路
- 前置：`股权投资被投企业估值辅助智能体(1)` 数据目录（本机缺失；远端或用户提供）。
- 内容：真实 data_root 下验证正向估值链路（替换空 data_root 失败路径验收）。
- 验收：A2A completed + 估值结果 JSON（含 xlsx 产物落盘）。

### B6. 06 官方 30 包（245G）验收
- 前置：远端环境（本地磁盘无法承载 245G）。
- 内容：远端执行 A5 准备的脚本，官方数据包下跑长任务轮询链路。
- 验收：官方包 completed；记录实际耗时与轮询行为。

### B7. 08 官方 STEP 复跑
- 前置：官方 STEP 文件（远端挂载或用户提供；本机当前为合成 STL 演示）。
- 内容：真实 STEP 输入跑 model→optimize 两步（带面 STEP 网格化能力 2026-11-02 起可用）。
- 验收：两步 completed + 工艺参数 JSON。

### B8. 04 正向链路与视觉验收
- 前置：真实 extracted/audit 数据；视觉结果核验（INCONCLUSIVE，需真实视觉证据或人工核验）。
- 内容：正向链路验证（替换空 extracted 失败路径验收）+ 视觉输出达标复验。
- 验收：A2A completed + 视觉结果有真实证据支撑；否则如实标未验证。

---

## C 档 · 需用户决策后才能动

### C1. catalog/sync 对 ai4s 的语义与适配方向
- 现状：对 9 个 ai4s provider 调用 sync 均 409 `native_catalog_unavailable`（端点面向有本地项目索引的 native 应用；ai4s 目录关联实际经 `linkObservedSession` 生效，实体 ID 已验为 UUID v7）。
- 选项：①维持现状（文档声明 sync 对 ai4s 语义不适用）；②补 ai4s catalog 适配器（实现 Ai4sLibrary/Inventory，使 sync 可用）。
- 影响：②需新增 KeeCo 侧实现并回归，①仅需文档说明。

### C2. 09 SDPC 专有格式支持
- 现状：SDPC 依赖 libde265+numpy，与"零第三方依赖"竞赛硬约束矛盾；serve 如实返回 unsupported；BMP/PNG 路径已通过。
- 选项：①保持不支持（BMP/PNG 通道交付）；②为 09 单独放宽约束（Docker 内置解码依赖或独立解码服务）。
- 决策依据见 A8 材料。

### C3. layer 4 验收环境授权
- 内容：是否允许在桌面宿主/日常授权网关环境执行会话级联调（涉及真实模型计量消耗），还是保持隔离环境跳过并标未验证。
- 影响：决定 B1 能否执行及"交付使用"最终口径。

### C4. （备注）外部智能体在线 Web 扩展
- 现状：按 2026-10-20 决策，外部智能体接入与运行首期只在桌面端，云端 Web 暂不纳入。
- 若需在线网页端也支持外部智能体，属新范围决策，需单独确认建设范围（云端外部 Agent 执行/调度或 Web→桌面转发通道）。

---

## 三、建议执行顺序

1. **先做 A 档**（低成本、高确定性）：A1（09 --port）、A2（鉴权硬化）、A6（打包隔离核查）、A4（07 诊断）、A3（01 数据核查）。
2. **A5/A7/A8 同步产出**（脚本、入口骨架、决策材料），为 B 档和 C 档铺路。
3. **等 C 档决策**：C1/C2 决策后对应实施；C3 决策决定 B1 是否执行。
4. **B 档按数据/环境就绪推进**：B1/B2 依赖桌面宿主与授权模型；B3–B8 依赖数据源（多数在远端）。
5. 每完成一项按 A 档验收标准留证据（报告/脚本输出），最终汇总更新验收报告。

## 四、约束重申（执行时不可越界）

- 零第三方依赖、python 3.8 兼容、推理禁读 fixtures/ground_truth.json（A2/A6 硬化不得破坏）。
- 实体 ID 一律后端 UUID v7；前端禁生成；provider/serviceId 仅为协议别名。
- 调试/验收模型调用必须真实模型，禁 mock/stub/固定回复；不注入 llm.json 或任何真实凭据。
- 验收用独立 SQLite/附件/cookie，结束后清理；`cleaned=true` 才算完整。
- 本清单整理阶段未修改任何实施代码；A 档实施前若涉及对 9 个项目代码的改动，按"按需确认"模式执行并先说明改动点。

## A 档实施结果（2026-11-03，A1–A8 全部完成）

| 项 | 结果 | 证据 |
|---|---|---|
| A1 09 --port | 通过 | 09 serve.py argparse --port（默认 18009）；--port 18019 实测监听 127.0.0.1:18019、card 200。附带修复 07/08/09 _KIT_ROOT bootstrap 少一层目录 |
| A2 鉴权与绑定 | 通过 | agentkit/a2a.py 可选 token 鉴权（默认关闭、card/health 公开）；02/04/07 接入；02 绑定收敛 127.0.0.1；401/200/card 公开实测 |
| A3 01 真实数据 | 受限→转 B3 | 本机无真实数据；记录 docs/reviews/2026-11-03-ai4s-a2a-a3-realdata-note.md 含 B3 接入步骤 |
| A4 07 smoke 诊断 | 通过 | 报告 ai4s_code/docs/reviews/2026-11-03-ai4s-a2a-a4-07-smoke-diagnosis.md：根因=LNS 墙钟限时与机器速度相关（非 3.14 数值差异），候选修复见报告 |
| A5 数据接入脚本 | 通过（08 实测） | scripts/acceptance/ai4s-data-rerun.mjs；数据未就绪优雅 data-not-ready；08 全链路 completed |
| A6 禁读 GT 守卫 | 通过 | a2a.py guard_input_path 接入 7 项目路径输入点（02/03 无路径输入）；8 项目新增测试全过；07 dataset.json 放行 |
| A7 --session 骨架 | 通过 | ai4s-plugin-a2a-real.mjs --session；无模型时 unverified 不误报；回归 passed/cleaned=true |
| A8 SDPC 决策材料 | 完成（待 C2） | docs/reviews/2026-11-03-ai4s-a2a-a8-sdpc-options.md；倾向 ②b 独立解码/离线导出 |

逐项证据与验收报告合并见 docs/reviews/2026-11-03-ai4s-plugin-a2a-acceptance.md「A 档补强实施记录」章节。