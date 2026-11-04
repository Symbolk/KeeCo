# E 阶段隔离验收：KeeCo 桌面端 ai4s 插件 × 9 个 AI4S A2A 服务真实互操作

日期：2026-11-03。Windows 本机（PowerShell，Node v22.23.2，Python 3.14.7），仓库根 `D:\yingyong\KeeCo`。
本阶段只做隔离真实互操作验收，不重新实施 B（AI4S 侧 A2A 适配层）与 C（KeeCo ai4s 插件）。

## 总结论

- `passed = true`，`cleaned = true`，`errors = []`（与 `.local/ai4s-e-run/report.json` 一致）。
- 9 个 AI4S 服务的 A2A 协议真实互操作：**9/9 通过**（7 个 `completed`、2 个按契约 `failed`）。
- KeeCo 插件层（无模型）：列表、setup、能力授权开关、UUID v7 目录关联、一次真实 connection.run 全部通过。
- 真实模型会话级联调（layer 4）：**未验证**（原因见下，非通过）。
- 本地 dev 栈（8080/4310）只读复核：**未通过探测**（ingress 在本无桌面宿主上下文无法启动），原因见下。

> 本验收全部真实，未使用任何 mock / stub / 固定回复 / 预录响应。AI4S 侧推理零模型；layer 4 只验证会话编排链路，不验证 AI4S 算法。

## 验收入口与证据

- 新验收入口：`scripts/acceptance/ai4s-plugin-a2a-real.mjs`。
- 运行命令：`node --import tsx scripts/acceptance/ai4s-plugin-a2a-real.mjs .local/ai4s-e-run`。
- 机器可读证据：`.local/ai4s-e-run/report.json`（含逐项 checks、layer3、modelSession、projectResults）。
- 隔离约定：`mkdtemp` 临时目录承载独立 SQLite、附件目录、独立 cookie 名（`ai4sacc_*`）、随机主密钥；结束 `rm -rf` 临时目录并 kill 全部 python serve 与隔离宿主。复核：验收后 `18001–18009` 无监听、无残留 `serve.py` python 进程、无残留 `keeco-ai4s-accept-*` 临时目录。

## 构建 / 测试证据（重跑，未改实施代码）

- `tsc -b`：`TSC_EXIT=0`。
- `vitest run tests/ai4s-a2a-protocol.test.ts`：`6 passed (6)`，`VITEST_EXIT=0`。
- B1/B2 Python 侧既有证据：01/02/04/05/06/08/09 `tests/test_a2a.py` 全绿；03 除 2 个既有样例集缺失 error（与 A2A 无关）；07 除既有 `smoke test_all_events_replan` 失败（E1 变更占比 0.262>0.2，smoke 不 import serve，非 A2A 引入）。本轮 E 阶段直接对 9 个 serve.py 实测，覆盖并补充了上述缺口。

## 各项目逐项目验收结果（layer 2 直接 A2A）

每项目均实测：GET `/a2a/agent-card.json`（`protocolBinding=JSONRPC`、url 以 `/a2a/v1` 结尾、skills 非空）、`SendMessage`→终态、同 messageId 幂等（同 taskId）、`GetTask`、`CancelTask`（终态幂等）、未知 taskId→`-32602`。

| 端口 | provider 值 | 别名 | 期望终态 | 实际终态 | 结果 | 说明 |
|---|---|---|---|---|---|---|
| 18001 | ai4s-laser-health-monitor | laser-health-monitor | completed | completed | 通过 | 300 行合成遥测 CSV，处理 120 分钟，返回健康分 JSON |
| 18002 | ai4s-steel-fault-diagnosis | steel-fault-diagnosis | completed | completed | 通过 | 19 维真实特征→severity/evidence/root_causes JSON |
| 18003 | ai4s-multiagent-verification | multiagent-verification | completed | completed | 通过 | 临时最小语料（4 文档）真实跑 veri_chain 研判 |
| 18004 | ai4s-market-regulation | market-regulation-patrol | failed | failed | 通过（失败路径） | 空 extracted→`ValueError: 未找到任何证据帧`，错误文本非 JSON（契约如此） |
| 18005 | ai4s-equity-valuation | equity-valuation-advisor | failed | failed | 通过（失败路径） | 空 data_root + 不存在标的→`RuntimeError: 估值失败(404): 未找到标的` |
| 18006 | ai4s-space-data-quality | space-data-quality-auditor | completed | completed | 通过 | 3 个合成 AIA_AR 包，working→轮询→completed（长任务） |
| 18007 | ai4s-capacity-scheduling | capacity-scheduler | completed | completed | 通过 | 真实 `fixtures/dataset.json`，schedule 约 20s，working→轮询→completed |
| 18008 | ai4s-impeller-process | impeller-process-advisor | completed | completed | 通过 | 真实 STL 先 model 取 part_id，再 optimize 两步均 completed |
| 18009 | ai4s-karyotype | karyotype-review-assistant | completed | completed | 通过 | 真实 fixtures BMP，返回计数/质量 JSON |

- 06、07 两个长任务均验证 `working` 状态 + 轮询到 `completed`，符合“真实长任务 working→轮询→completed”要求。
- CamelCase 与 snake_case 方法别名兼容已实证：KeeCo 客户端用 `SendMessage/GetTask/CancelTask`，python dispatcher 同时接受 `message/send/tasks/get/tasks/cancel`（B1 别名声明），9 服务全部连通。
- 04、05 的 failed 是按各项目契约的失败路径：终态 `failed`、错误为可读异常文本、幂等/GetTask/CancelTask/-32602 全部成立。**不计为缺陷**。

## KeeCo 插件层（layer 3，无模型）

- 隔离宿主 `startPersonalLocal`（admissionRuns + hostKey 通道）启动无错，9 个 `createAi4sCordisPlugin` 装配生效。
- `GET /api/v1/external-agents`：返回 19 条 agents，其中 ai4s 条目 **9 个**，provider 值与契约逐一相等（`listProvidersMatch=true`）。授权/setup 前 9 个 state 均为 `login-required`。
- setup：`GET .../setup` 返回 `authMode=local`；POST `keeco` 模式被拒（**409**，经 `external_agent_setup_failed` 包装，底层为 ai4s 仅允许 `api-key` 的 `auth_mode_unsupported`）；POST `api-key`（含 base_url）保存 **200**。
- 能力授权：`external.ai4s-laser-health-monitor.run` 定义 `registered=true`；POST `capability-settings` enabled=true 返回 **200**。授权后列表状态由 `login-required` 推进为 `authorization-required`、`available=false`——这是设计行为，见“偏差与说明”。
- catalog/sync：对全部 9 个 ai4s provider 调用，**均返回 409 `native_catalog_unavailable`**。原因：`DesktopExternalAgentLibrary.read(ai4s-*)` 无原生项目/会话索引，返回 `unsupported`。ai4s 是 HTTP 算法服务，没有本地 native inventory 可供同步；该端点对 ai4s 语义上不适用（见“偏差与说明”）。
- 目录关联 UUID v7：`links.linkObservedSession(actor, 'ai4s-laser-health-monitor', {...})` 返回实体 ID `01a1a171-efd9-75de-bc90-267577275cf8`，校验为后端生成的 **UUID v7**（`entityIdIsUuidV7=true`）。前端不生成实体 ID，关联由后端 `sessions.createSession({sessionId: newEntityId()})` 落库。
- 真实 connection.run（审计账本）：复用宿主真实 external store，构造指向 `127.0.0.1:18001` 的已配置 `Ai4sConnection`，发起一次真实 run（prompt=合成遥测任务 JSON）。结果 `state=completed`，返回结构含 `externalCallId/protocol=a2a-1.0/pluginVersion/modelContentPolicy(provider=external-private)/output`，真实写入 external run 账本行。**这是真实 A2A 往返 + 真实账本，非 mock。**

## 真实模型会话级联调（layer 4）— 未验证

- 结果：`未验证`，原因：隔离宿主使用全新临时 SQLite，无已授权模型网关凭据（llm.json / 设备密钥不注入验收环境）；`/api/self/v1/models/default` 探测 `available=false`。按硬约束不使用 mock/固定回复/预录响应，故不宣称通过。
- 说明：AI4S 推理本身零模型；该层本只验证“会话模型→授权网关→external.run 工具→结果回传”编排链路。隔离宿主不具备已登录、已授权的网关上下文，该链路只能在接入日常授权模型后由桌面会话验收。此为环境边界，非代码缺陷。

## 本地栈复核（dev.ts，只读）

- 结果：**未通过探测**。启动 `npm run dev`（build:server + tsx scripts/dev.ts）后，API 反复退出：`KeeCo ingress could not start; check configuration and port availability`，随后 `API exited (1); retrying`。8080/4310/5173 均未监听，直接探测 4310 连接失败。
- 原因：8080 为 Nginx ingress，按 AGENTS.md 由桌面宿主负责生命周期；本验收为无桌面宿主的 headless Windows 上下文，ingress 无法绑定。
- 补充证据：隔离宿主直接从同一 `apps/api/dist/local-entry.js` 启动，已列出全部 9 个 ai4s provider，证明当前编译产物（含未提交改动）已装配 ai4s 插件；`tsc -b EXIT=0`。即“运行代码含 ai4s 插件”由隔离宿主实证，8080  ingress 不可用属环境边界，未静默跳过。

## 实施偏差与说明

1. **9 个独立 provider 值方案**：`packages/contracts/src/external-agents.ts` 为 9 个服务各定义独立 provider 值（`ai4s-laser-health-monitor` … `ai4s-karyotype`），`local-entry.ts` 对每个 provider 装配独立 `createAi4sCordisPlugin` 与独立 connection/tools。代码依据：`AI4S_SERVICES` 表逐项映射 provider/端口/超时，9 条 connection 在 `externalTools` 中逐一展开。本轮实测 9 个 provider 值在列表中逐一相等。
2. **catalog/sync 对 ai4s 返回 409 `native_catalog_unavailable`**：不是“未做”，而是该端点语义面向桌面 native 应用（codex/claude-code 等）的本地项目/会话索引；ai4s 为 A2A HTTP 算法服务，无 native inventory，`library.read` 返回 `unsupported`。ai4s 的会话关联实际通过 `linkObservedSession` 路径产生（已验 UUID v7）。若产品预期 ai4s 也能 catalog/sync，需要为 ai4s 定义 catalog 来源——本轮按“发现即记录”处理，未改实施代码。
3. **能力授权开关 200 但仍 `authorization-required`**：`external.*.run` 是 delegated 能力，`externalAgentAuthorized` 除 `enabled` 外还要求 `authorizationCoversDefinition(authorizationScope, definition)`，即一个由可信 pending call 产生的 resource scope；该 scope 只能在真实会话审批中 mint。隔离宿主无模型会话，无法产生该 scope，故停在 `authorization-required`。未授权拒绝路径（authorization-required）已实证；授权通过路径依赖 layer 4。
4. **09 不支持 `--port` 参数**：`09_karyotype/serve.py` main() 读取 `config.SERVE_PORT=18009`，不解析命令行端口覆盖。本轮以默认端口 18009 运行（与契约一致）；其余 8 个服务支持 `--port` 覆盖（02 为位置参数）。属实现差异，不影响 18009 互操作。
5. **05 默认数据根**：本机检出其默认数据根目录（`股权投资被投企业估值辅助智能体(1)`）不存在；验收通过显式 `data_root` 指向空临时目录走“不存在标的”失败路径，已达到预期 failed 契约。

## 凭据与密钥声明

- 验收全程未读取、未打印、未落盘 `llm.json` 或任何用户密钥；写入的 apiKey 为隔离占位串（`isolated-not-a-secret`），随临时 SQLite 一并删除。
- 本报告、`.local/ai4s-e-run/` 证据、验收脚本中均不含任何真实网关凭据、token 或设备密钥。

## 发现的缺陷 / 待决项（未自行修改实施代码）

1. `catalog/sync` 对 ai4s provider 一律 409 `native_catalog_unavailable`：若产品预期 ai4s 也有可同步的目录来源，需补充 ai4s catalog 适配器；当前为语义不适用，非崩溃。
2. 授权开关保存后无模型会话无法达成 effective `available`：delegated scope 依赖真实会话审批，layer 4 未验证项与此绑定。
3. dev.ts 在无桌面宿主的 headless 环境下 ingress 无法启动（环境边界，非代码缺陷）。

以上由用户决定修复路径，本轮未改动 B/C 已交付代码。
---

## A 档补强实施记录（2026-11-03，用户决策 A 档 8 项全部实施）

依据 docs/plans/2026-11-03-ai4s-a2a-remediation-checklist.md 执行；结果按验收标准逐项如实标记。

| 项 | 结果 | 证据 / 说明 |
|---|---|---|
| A1 · 09 补 --port | 通过 | 09 serve.py 改 argparse `--port`（默认 18009）；实测 `--port 18019` 监听 127.0.0.1:18019 且 card 200，默认 18009 不变。附带修复：07/08/09 serve.py 独立运行的 `_KIT_ROOT` bootstrap 原少一层目录（`python serve.py` 报 `No module named 'agentkit'`），已修正为三层 dirname |
| A2 · 鉴权与绑定硬化 | 通过 | agentkit/a2a.py 可选 token 鉴权（`a2a_auth_ok`，hmac.compare_digest，默认关闭＝与现状一致；agent-card/health 保持公开供 discovery 探测）；02/04/07 serve.py 接入 `--token`/`AI4S_TOKEN` 与业务端点鉴权门；02 绑定由 0.0.0.0 收敛 127.0.0.1（9 个 serve.py 已无 0.0.0.0 绑定）。实测：无 token 401、错 token 401、正确 Bearer 200、card 200 公开、业务端点 401、鉴权关闭完全放行、环境变量回退正常；02/04/07 unittest 全绿 |
| A3 · 01 真实数据核查 | 受限 → 转 B3 | 本机无真实遥测数据（knowledge/ 仅故障知识 CSV、无 data/、全盘搜索无 telemetry_1min.csv、D:\lel_work 未挂载）。记录 docs/reviews/2026-11-03-ai4s-a2a-a3-realdata-note.md：官方开发包结构、放置建议、复跑命令（serve 18001 + SendMessage data_dir）与输出口径（minutes_expected==minutes_processed、90 天包=43200 等） |
| A4 · 07 smoke 诊断 | 通过（诊断，不改实现） | 报告 ai4s_code/docs/reviews/2026-11-03-ai4s-a2a-a4-07-smoke-diagnosis.md。根因：非 3.8/3.14 浮点或随机数差异（唯一随机源固定种子 random.Random(20261022)、算术全整数）；LNS「迭代上限为主、墙钟限时兜底」被 60s 墙钟抢先触达（本机 E1 L2 solve 2044/3000 迭代），最终计划对机器速度敏感、跨环境不可复现；3.8 基线旧产物 out/replan_E1.json 变更占比 0.157853=200/1267 通过属「偶然通过」。候选修复：测试侧调小 LNS_MAX_ITER 并放大 time_limit（沿用 test_deterministic 既有做法）或向 solve()/replan() 透传 max_iter；不推荐调阈值掩盖。对 A2A 无影响（smoke 仅 import config+src.*，不 import serve/a2a） |
| A5 · 数据接入脚本 | 通过（08 实跑；06/03/05 待数据） | scripts/acceptance/ai4s-data-rerun.mjs（`--project 06|03|05|08|all`；数据路径映射 D:\lel_work ↔ /data/ai4s_code；06 包结构校验、08 自动 `python fixtures/_build.py` 且 model 任务输入 .step→.stl 映射；结果落盘 `<evidence>/rerun-report.json`）。实测：数据未就绪时 4 项目均优雅 `data-not-ready` 并打印应放置路径；08 真实 STL 全链路 model+optimize completed（证据 .local/ai4s-rerun-08/） |
| A6 · 打包隔离（禁读 GT） | 通过 | agentkit/a2a.py `guard_input_path`（abspath+realpath 归一化；拒绝 fixtures/ground_truth.json、项目根内 eval/ 目录、系统目录；跨盘符 relpath ValueError 已降级处理）；01/04/05/06/07/08/09 路径输入点接入（02/03 无运行时路径输入点，已注明）；8 项目追加守卫/token 测试全过；07 合法 fixtures/dataset.json 排产 21.2s completed（放行证据）。9 项目 unittest 汇总：01/02/04/05/06/08/09 OK，03 errors=2（既有样例集缺失）、07 failures=1（既有同因），无新增失败 |
| A7 · 验收入口 --session 骨架 | 通过 | ai4s-plugin-a2a-real.mjs 增 `--session [modelId]` + `runRealModelSession` 骨架（chromium→选/提及 ai4s→授权网关 external.run→审计账本/计量回执，TODO 占位）；sessionCheck 三分支（未启用/无 modelId/网关不可用）一律 unverified 不误报。实测 `--session sophnet/qwen3.7-max`：网关探测 available=false → sessionCheck=unverified（原因如实）；无 --session 回归 passed=true/cleaned=true/errors=[]；README AI4S 条目已补用法一行 |
| A8 · SDPC 决策材料 | 完成（待 C2 决策） | docs/reviews/2026-11-03-ai4s-a2a-a8-sdpc-options.md。约束原文证据：ai4s_code/BOOTSTRAP.md:7「零第三方依赖（仅标准库）；推理链路禁读 fixtures/ground_truth.json」、交接总览:12「数据预处理脚本可放宽」（②b 豁免先例）。建议倾向 ②b 独立解码/离线导出（推理链保持纯标准库、A2A 契约基本不动）；前置确认官方评分输入形态。本机探测：numpy 2.5.4 可导入（远端 3.8.10 应 pin 1.24.4）、libde265 不可用（Linux 远端可 apt 安装） |

约束合规确认：A1/A2/A6 全部改动保持零第三方依赖与 python 3.8 兼容（无 match、removeprefix、运行时求值 `X | Y`）；未触碰 agent.py/run.py/eval.py/主包/既有测试逻辑；未读取或落盘 llm.json 及任何真实凭据（token 仅进程内存，测试 token 为合成占位符）；改动前已向用户说明 9 项目代码改动点。
