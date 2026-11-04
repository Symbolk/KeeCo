# 9 个 AI4S 智能体项目以插件 A2A 方式接入 KeeCo：架构分析与实施设计

> 日期：2026-11-03
> 性质：架构分析与实施设计文档（设计稿）。所有「已实现 / 设计中 / 需新建 / 未验收」标注均以 2026-11-03 工作区源码或设计文档原文为准；文档中未标注处如实写明，不夸大现有能力。
> 范围：
>
> `D:\yingyong\KeeCo\ai4s_code\projects`
>
>  下 9 个算法型 Python 智能体项目，以「插件 + A2A」方式接入 KeeCo 桌面端，并在 KeeCo 中形成 9 个可正常使用的智能体条目。
> 关联设计：
>
> `docs/plans/2026-10-20-agent-control-sequencing-design.md`
>
> 、
>
> `docs/plans/2026-10-15-heterogeneous-agent-admission-design.md`
>
>  等（见文末来源索引）。



***

## 0. 摘要（结论先行）



1. **形态结论**：9 个 AI4S 项目归入「**接入现有服务**」形态（admission 设计中的「LangGraph 等代码智能体 / 企业自研」行）：Python 服务继续以自有进程运行，**KeeCo 侧新增一个 HTTP A2A 客户端形态的 provider 适配**，由 KeeCo 桌面受信宿主作为 client 委托任务。治理档位首期为「**接口级接入**」；不采用进程接管 / 托管执行（本期不做独立决策）。CLI 仅作补充，A2A 失败不静默回退。

2. **代码现状关键事实**：现有 10 个外部 provider（codex/claude-code/opencode/cursor/kimi-work/zcode/workbuddy/deepseek-harness/openclaw/hermes-agent）**全部是 KeeCo 本地 spawn 的 CLI / 进程型**；代码中唯一 HTTP A2A 1.0 客户端是 `openclaw-host.ts`，但它只连 KeeCo 自己 spawn 的 loopback Gateway——**仓库中不存在「连接已独立运行的远程 HTTP/A2A 服务」的现成 provider 实现**，这是必须新建的部分；其余授权链、目录行、活动账本、模型内容策略均可复用。

3. **KeeCo 侧最小新增**：① `contracts/external-agents.ts` 枚举追加 provider；② 新 Cordis 连接工厂（内部为 HTTP A2A client，参考 `openclaw-host.ts` 拆掉 spawn 所有权部分）；③ discovery 定义 9 个服务行 + 端点可达性探测替代可执行文件探测；④ setup 表单（baseUrl/token/model）；⑤ 目录行 + 会话 @提及 + 能力授权消费（复用现有模板）。

4. **AI4S 侧**：7/9 项目已有 `http.server` 的 serve.py（02/03/04/05/07/08/09），**01/06 无 serve.py 需新建薄包装**；各 serve.py 需增加 A2A 1.0 端点（agent-card.json + JSON-RPC），因为 `packages/protocol-a2a` 的入站 server 是「外部调用方驱动 KeeCo 自家智能体」的门，**不能直接作为 Python 服务的 A2A host**。

5. **模型策略**：9 项目推理链路全部为纯算法 / 零模型调用（01 健康分本地回放、02 GNB、03 确定性规则、04 规则视觉、05 本地公式、06 规则评分、07 OR 求解、08 NSGA-II、09 规则检出）→ 推理侧无 DLP 面；9 项目共用的 `agent.py` 多角色文案层走 AI4S 自有网关凭据（`ai4s_code/agentkit/llm.json`，**内含真实 API 密钥，接入时须按 external-private 处理或替换为 KeeCo 侧凭据通道**）。默认 **external-private**（符合「外部框架用自己的模型和凭据」设计约束）；走 keeco-gateway 需新建凭据下发通道。

6. **就绪度分档**（11/12 号分析文档实测结论）：A 级可直接接入 = 01、05；B 级可接入但有余量 / 质量边界 = 02、03、07；C 级需先迁移真实数据 = 06、08；D 级数据可用性未解决 = 09；04 为工程全绿、视觉能力 INCONCLUSIVE。**端到端验收只能在远端&#x20;**`/data`**&#x20;环境或数据就绪后进行**（官方数据约 249G 驻留远端，本地 Windows 无任何赛道数据）。

7. **分阶段**：阶段 A 机制定稿（本文档）→ 阶段 B AI4S 侧 A2A 适配层（01/06 新建、其余加端点、统一端口、fixtures 构建、数据路径映射）→ 阶段 C KeeCo 侧插件（枚举 / 探测 / 连接工厂 /setup/ 装配）→ 阶段 D 授权与使用闭环（能力授权、产物落盘、活动投影、审计三分类）→ 阶段 E 桌面验收（对齐 sequencing 阶段二清单，真实模型、隔离验收、不夸大）。



***

## 1. 背景与目标

KeeCo 是灵玑 OS 的产品级呈现，安全管控是其自身能力。`ai4s_code/projects` 下 9 个智能体项目是 2026 怀柔科学城 AI for Science・OPC 创新挑战赛（揭榜挂帅）的参赛实现，统一为「零第三方依赖、Python 标准库、推理链路禁读真值」的算法型 Python 智能体，各有 `serve.py`（部分）或 CLI 回放 / 推理入口。

目标：以「插件 A2A」方式把 9 个项目接入 KeeCo 桌面端 —— 接入后 KeeCo 中**自动形成 9 个智能体条目**，每个条目可被发现、被授权、被会话 @提及委托任务，任务状态与产物进入 KeeCo 共享会话与审计账本，并能与 KeeCo 的授权、模型策略、文件与记忆边界结合使用。

本设计的硬约束（源自仓库 AGENTS.md 与上述设计文档，原文摘录见来源索引）：



* 外部智能体接入与运行**首期只在桌面端**；云端 Web 不建转发通道。

* **A2A 优先、非侵入**：不注入代码、不替换运行时、不取得私有凭据、不接管进程；A2A 不具备的能力不凭界面推定；CLI 仅受限补充。

* 事实三分类：KeeCo 已执行 / 核实的事实、协议观察、对端自报，分别记录；完成判定以外部调用账本 completed 记录为准。

* 智能体目录用 AgentCatalog、授权用 AgentGrant；实体 ID 一律后端分配小写 UUID v7；不新增 AaaS/aaas 命名。

* 调试 / 验收模型调用必须真实模型，禁 mock；未验收能力不得展示为可用。



***

## 2. 现状盘点

### 2.1 KeeCo 侧：外部智能体 / A2A 设施（已实现 vs 缺口）

以 `packages/protocol-a2a`、`packages/contracts/src/external-agents.ts`、`packages/plugins/src/builtin/external-agents/`、`packages/agent-runtime/src/execution/` 源码为准：



| 能力面                            | 现状                                                                                                                                                                               | 证据（文件级）                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A2A 协议底座（双向）                   | **已实现**：入站 HTTP server（card.json + JSON-RPC + SSE）与出站 client 均完整，A2A 1.0 JSON-RPC over HTTP                                                                                      | `protocol-a2a/src/{http,server,client,mapping,store,peers,peer-credentials,authz,types,card}.ts`  |
| 入站 server 的用途边界                | 入站 server 把消息 submit 到 KeeCo 自家 `AgentRunService`、卡片源是 KeeCo 已发布 agent——**不是通用 Python 服务 A2A host**                                                                              | `server.ts RunBackedA2ARequestHandler`；`apps/api/src/a2a.ts`                                      |
| 出站 client 治理模型                 | 走「批准 peer + 密封凭据（AES-256-GCM）」mesh 治理；9 个内部算法服务接入可选用此模型或轻量 client                                                                                                                | `client.ts A2AOutboundService`、`peer-credentials.ts`                                              |
| 外部 provider 形态                 | **10 个 provider 全为本地 spawn CLI / 进程型**；唯一 HTTP A2A client（openclaw-host）只连自己 spawn 的 loopback 进程；**无「连接既有远程 HTTP/A2A 服务」的 provider**                                             | `external-agents/openclaw-host.ts`、`native-acp.ts`、`workbuddy-http.ts`（ACP streamable-HTTP 非 A2A） |
| 插件三件套（run/status/reconcile 工具） | **已实现且可复用**：`createConnectionPlugin` 模板 + capability 授权链 + 幂等 digest                                                                                                             | `external-agents/index.ts`                                                                        |
| 目录 / 发现                        | 扫描产出 `ExternalAgentAvailability` 目录行（installed/available/state 状态机、aliases、installationUrl）；探测语义为可执行文件                                                                           | `external-agents/discovery.ts`、`catalog-plugin.ts`                                                |
| setup 配置                       | SQLite `external_agent_settings`（account+provider 主键，model/auth\_mode/base\_url/sealed\_key）；API Key 密封存储                                                                        | `external-agents/setup.ts`                                                                        |
| 授权消费                           | 无独立 AgentGrant 表；链路 = 会话选执行者 → run 绑定 capability → `permissions.assertCall` → accountId 解析；撤权 / 超时收尾进程组                                                                          | `index.ts`、`local-entry.ts`；**存在缺口：通用 AgentGrant 闭环未验收**（enterprise-control-runtime 文档已核查）        |
| 模型内容策略                         | `EXTERNAL_AGENT_MODEL_CONTENT_POLICY`（external-private，DLP 未覆盖）与 `EXTERNAL_AGENT_GATEWAY_CONTENT_POLICY`（keeco-gateway）已实现；relay 机制面向 KeeCo spawn 的本地进程（loopback 注入），**远程服务不可用** | `external-agents/model-relay.ts`、contracts                                                        |
| 执行引擎                           | 全部 spawn 导向（IsolatedStdioHost/spawnProtocolProcess/nativeDesktopProfile），**macOS only、Windows 直接拒绝**；AI4S「Python 自行 serve、KeeCo 纯 HTTP 调用」形态不需要进程引擎                              | `agent-runtime/src/execution/`                                                                    |
| 装配位置                           | builtin 插件在 `apps/api/src/local-entry.ts` 代码级显式装配，**仅桌面本地入口**                                                                                                                    | `local-entry.ts`（约 L3617-3660）                                                                    |

### 2.2 AI4S 侧：9 项目统一骨架与共享 agentkit



* 9 项目同构：顶层 `agent.py / run.py / eval.py / serve.py（7 个有）/ config.py（4 个有）/ Dockerfile（8 个有）/ tests/ / fixtures/ / reports|out/`；约 177 源文件、28,735 行；推理链路零第三方依赖（**09 是唯一矛盾点：numpy 硬依赖**）。

* 共享 `ai4s_code/agentkit/`（`llm.py` + `team.py` + `llm.json`）：每个项目的 `agent.py` 调 `run_team(track, title, task, case, roles, out_path)`，多角色 LLM 交接，输出 `runs|out/agent_session.json`；LLM 走 OpenAI 兼容网关 `platform.tlaic.ac.cn/api/gateway/v1`（模型 `sophnet/DeepSeek-V4-Flash-0731`），配置可用 `AGENT_LLM_URL/AGENT_LLM_API_KEY/AGENT_LLM_MODEL` 覆盖。

* **重要边界**：9 项目的「推理 / 评分 / 服务链路」全部纯算法、不调网关；**LLM 只出现在 agent.py 文案协同层**，且 eval/score 明确不调用网关。

* 硬约束：远端 python3=3.8.10（勿用 3.9+ 语法）；推理链路禁读 `fixtures/ground_truth.json`；文档中 `d:\lel_work\...` 为本机开发路径，远端等价根 `/data/ai4s_code`。

### 2.3 九项目 × 接入维度速览



| 项目          | 就绪档 | serve.py/ 端口              | 推理模型               | agent.py LLM | 本地数据                  | 接入主要缺口                                             |
| ----------- | --- | ------------------------- | ------------------ | ------------ | --------------------- | -------------------------------------------------- |
| 01 激光器健康监测  | A   | **无 serve.py**            | 纯算法（本地回放 7s）       | 有（双岗）        | 无                     | 新建 HTTP/A2A 薄包装；注入远端数据包                            |
| 02 钢铁故障诊断   | B   | 有 / 8080（0.0.0.0）         | 纯算法 GNB            | 有（双岗）        | 无                     | 绑定收敛 + 认证；train.py 不得包装为生产 skill                   |
| 03 多智能体可信研判 | B   | 有 / 8000（127.0.0.1）       | 纯规则零 LLM           | 有（四岗）        | **无**（语料目录不存在）        | 语料挂载；/eval 不包装；端口与 04 冲突                           |
| 04 市场监管自主执行 | 另评  | 有 / 8000（127.0.0.1）       | 规则视觉（INCONCLUSIVE） | 有（双岗）        | 无                     | extracted 语料未就绪；视觉能力如实声明；端口与 03 冲突                 |
| 05 股权投资估值   | A   | 有 / 8055                  | 本地公式引擎             | 有（双岗）        | 无                     | 20 标的资料包注入；xlsx 二进制产物回传                            |
| 06 空间数据质量   | C   | **无 serve.py**（run.sh 薄壳） | 纯规则评分（33s/30 包）    | 有（双岗）        | 无                     | 新建适配层；245G 数据仅远端；远程执行通道                            |
| 07 有限产能排产   | B   | 有 / 8077（127.0.0.1）       | OR 求解器（60.5s 最重）   | 有（四岗）        | **有**（orders.csv 已就位） | 认证；质量边界如实（未达 B0）                                   |
| 08 叶轮工艺参数   | C   | 有 / 8088                  | NSGA-II + 代理模型     | 有（双岗）        | fixtures 残缺           | 先跑 `fixtures/_build.py`；8 个 STEP 远端挂载；/model 路径白名单 |
| 09 染色体核型    | D   | 有 / 8089                  | 规则检出（未达临床 F1）      | 有（三岗）        | fixtures 合成           | SDPC 解析可用性；libde265+numpy 依赖；辅助 + 人工复核定位           |

> 端口冲突实况：03 与 04 默认同占 8000；02 占 8080。多服务同机运行必须统一端口分配（见 §4.5.4）。



***

## 3. 逐项目接入画像（A2A Agent Card 映射 + KeeCo 目录条目 + 接入要点）

每个项目的 A2A Agent Card 建议字段与 KeeCo 目录条目映射如下；skills 取自该项目 serve/CLI 的真实接口，未虚构能力。

### 3.1 01\_laser\_health\_monitor（激光器健康监测与故障预测）



* **接口契约**：CLI `run_replay.py --data <数据包>/data --out predictions.jsonl [--score --gold --package]`；`Model.predict(packet)` 兼容发榜方 replay 插件协议；输出行含 timestamp/health {system,oscillator,pump}/anomaly/warning/causes \[]/evidence \[]/troubleshooting\_order/advice/audit。**无 HTTP**。

* **A2A Card**：name=`laser-health-monitor`；skills=\[replay 回放，diagnose 诊断解释]；endpoint=CLI→需新建 HTTP 薄包装；authentication = 连接层 Bearer token。

* **KeeCo 目录条目**：名称「激光器健康监测智能体」；provider=`ai4s`；入口 `python serve.py --data <root>`；模型策略 = 推理 external-private（无模型），agent.py 文案层 external-private（AI4S 网关）。

* **接入要点**：① 新建 serve.py + A2A 端点，把 `Model.predict(packet)` 暴露为任务；② 数据包以 `--data` 注入（远端 `/data/opc赛事/激光器.../`）；③ 标签文件（cases/degradation/health\_reference/normal\_windows/exclusions）仅评分阶段可读，推理包装不得触碰 —— 隔离最干净，直接沿用。

### 3.2 02\_steel\_fault\_diagnosis（钢铁设备故障预测与根因诊断）



* **接口契约（已核实）**：`POST /diagnose {device_type, raw{19 物理量}}` → 完整诊断 dict；`POST /diagnose/batch`（≤5000 条，超限 413，未知设备 400）；`GET /health`、`GET /models`。常驻 8080（ThreadingHTTPServer，预载 6 设备模型 + KB）。

* **A2A Card**：name=`steel-fault-diagnosis`；skills=\[diagnose 单条诊断，diagnose\_batch 批量诊断]；endpoint=http://host:8080；authentication = 需补（现零鉴权）。

* **KeeCo 目录条目**：「钢铁设备故障诊断智能体」；provider=`ai4s`；入口 `python serve.py 8080`；模型策略 = external-private（自带模型文件）。

* **接入要点**：① 现成 HTTP 服务，A2A 包装成本最低；② 绑定从 0.0.0.0 收敛 + 连接层 token；③ `train.py`（训练）与 `--eval`（读标签）不包装为生产 skill。

### 3.3 03\_multiagent\_verification（多智能体可信研判与证据链溯源）



* **接口契约（已核实）**：`POST /analyze {topic, question}` → conclusion/supporting\_facts/conflict\_resolution/evidence\_clusters/depends\_on/assertion\_map/self\_check；`GET /tree/{conclusion_id}`、`GET /evidence/{fact_id}`、`GET /html/{topic}`；`POST /eval`（非 single 模式主动 400，LOTO 必须 CLI）。默认 127.0.0.1:8000，语料根由 `__file__` 推导（本地不存在）。

* **A2A Card**：name=`multiagent-verification`；skills=\[analyze 专题研判，evidence 证据回链，tree 推理树]；endpoint=http://host:8000。

* **KeeCo 目录条目**：「多智能体可信研判智能体」；provider=`ai4s`；模型策略 = external-private（确定性规则，零 LLM）。

* **接入要点**：① 语料目录未就绪，接入前必须挂载「样例集 - 拓尔思」并校验专题结构；② 默认绑 127.0.0.1 需按连接配置暴露；③ `/eval` 不包装；④ 端口与 04 冲突，需统一分配。

### 3.4 04\_market\_regulation\_agent（市场监管业务平台自主执行）



* **接口契约（已核实）**：`POST /task {instruction, max_cameras, frames_per_camera, inject_faults, task_id}` → out/\<task\_id>.json（plan/rounds/events/actions/platform{...}/vision/recovery/timeline/audit）；`POST /roi`；`GET /task/<id>`、`/audit/<id>`、`/html/<id>`、`/frame`；`POST /eval`。默认 127.0.0.1:8000；平台 Mock 走进程内复刻（MR\_BASE\_URL 可覆盖）。

* **A2A Card**：name=`market-regulation-patrol`；skills=\[execute\_patrol 巡检执行，configure\_roi, get\_task\_result, get\_audit\_replay, run\_selftest\_eval]；endpoint=http://host:8000。

* **KeeCo 目录条目**：「市场监管巡检智能体」；provider=`ai4s`；模型策略 = 推理 external-private（规则视觉零模型），agent.py 文案 external-private。

* **接入要点**：① extracted 语料（1667 张截图）未就绪，/task 端到端需先挂载数据根；② serve 零鉴权且同步执行整段编排（≤20 轮），A2A 包装需排队 / 超时；③ 视觉准确率官方结论 INCONCLUSIVE，能力声明必须写「规则视觉 + UNKNOWN 弃权」，不得宣称端到端判定达标。

### 3.5 05\_equity\_valuation（股权投资被投企业估值）



* **接口契约（已核实）**：`POST /parse {target}`、`POST /valuation {target, data_root?}` → {valuation{low,mid,high}, conclusion, comparables, artifacts{xlsx}, issues}；`POST /batch {workers}`；`GET /health`、`/targets`、`/valuation/<id>`、`/diff/<id>`。默认 127.0.0.1:8055。

* **A2A Card**：name=`equity-valuation-advisor`；skills=\[list\_targets, parse\_target, valuation, diff, batch\_valuation]；endpoint=http://host:8055。

* **KeeCo 目录条目**：「股权估值辅助智能体」；provider=`ai4s`；模型策略 = external-private（金额全部本地公式）。

* **接入要点**：① 20 标的资料包未在本机，/targets 需数据根注入；② 产物含 xlsx 二进制底稿 ——KeeCo 需支持文件产物回传 / 落盘（走文件审批端口）；③ 输出保留「初步意见、评估师复核」人机边界。

### 3.6 06\_space\_data\_quality（空间科学数据集质量评价）



* **接口契约（已核实）**：CLI `python run.py --root <publish根> [--scan] [--out]`（run.sh 为薄壳转 run.py → eval\_publish.main ()）；输出 scan {packages \[], alignment} + metrics {D,S\_Q,R,total,critical\_recall,completion,gates}；退出码 0 = 完成度≥0.90 且关键召回≥0.80。**无 HTTP、无常驻服务**。

* **A2A Card**：name=`space-data-quality-auditor`；skills=\[scan\_and\_score 数据集质检评分，rescore 复用扫描重评分]；endpoint = 需新建（CLI 批处理包装）。

* **KeeCo 目录条目**：「空间数据质量评价智能体」；provider=`ai4s`；入口 `python run.py --root <dir> --out <json>`；模型策略 = 评分零模型（external-private）。

* **接入要点**：① 245G publish 集仅远端 `/data/opc_train/space_v34/publish`，本地无法端到端跑，需远端执行通道（或先以合成数据验收接口）；② A2A 包装成本三项目最高（无现成服务）；③ 档位标签 CATALOG 硬编码在评分脚本内，属评测参考，不得泄漏进扫描器 / 推理包。

### 3.7 07\_capacity\_scheduling（有限产能排产与动态重排）



* **接口契约（已核实）**：`POST /schedule {dataset, plan_id?, guard_metrics?}`、`POST /replan {dataset, plan, event}`、`POST /verify {dataset, schedule}`、`GET /plan/{id}`、`GET /plan/{id}/diff/{rev}`、`GET /explain/{id}`；输出 plan\_id/dataset\_id/objective/rule/metrics {on\_time\_rate,total\_tardiness,makespan,setups,...}/schedule {op\_id:{machine\_id,start,end}}/warnings/verification/explanations。默认 127.0.0.1:8077。

* **A2A Card**：name=`capacity-scheduler`；skills=\[schedule 排产，replan 动态重排，verify 校验，explain 解释]；endpoint=http://host:8077。

* **KeeCo 目录条目**：「有限产能排产重排智能体」；provider=`ai4s`；入口 `python serve.py`；模型策略 = external-private（推理零模型；agent.py 四岗文案 external-private）。

* **接入要点**：① 数据就绪度最佳（data/orders.csv 已就位、fixtures 三件套齐全、eval 31/31 PASS），唯一硬伤是无鉴权 + 绑 127.0.0.1；② 单次排产 20.2s、E1 重排最长 60.5s——A2A 超时须按此量级（>120s 或异步轮询）；③ 质量边界如实：准交率 0.475 vs B0 目标 0.85、总延期 13,898 vs 96 订单・小时 —— 随卡片保留，不得宣称达标。

### 3.8 08\_impeller\_process\_params（开式叶轮工艺参数推荐）



* **接口契约（已核实）**：`POST /model {path, part_id?, material?, machine_id?}`（path 是服务器本地路径，非上传）→ features/machinability/warnings（结果存内存 \_STATE）；`POST /optimize {part_id, weights?, constraints?}` → plans/pareto\_front/loop/surrogate\_dev/exports/elapsed\_s；`GET /plans/{part_id}`、`GET /export/{plan_id}`、`POST /feedback`。默认 8088。

* **A2A Card**：name=`impeller-process-advisor`；skills=\[parse\_model 模型解析，recommend\_params 参数推荐，get\_plans, export\_cards 工艺卡片导出，feedback\_write]；endpoint=http://host:8088。

* **KeeCo 目录条目**：「叶轮工艺参数推荐智能体」；provider=`ai4s`；模型策略 = external-private。

* **接入要点**：① **本地 fixtures 残缺**（kb/、cases.json、surrogate\_samples.json、ground\_truth.json 均缺），部署必须先跑 `python fixtures/_build.py`（现有 Dockerfile 未跑）；② 官方 8 个 STEP 需只读挂载远端目录 + 约定模型根路径，/model 需路径白名单；③ 参数为理论推荐、未经加工验证，卡片须声明该边界（官方 docx 是图片、xlsx 无加工结果）。

### 3.9 09\_karyotype（染色体核型分析辅助）



* **接口契约（已核实）**：`POST /analyze {slide|path, expected?}` → result\_id/summary{count\_total,expected,abnormal\_count,suspicious\_count,by\_type}/quality/instances\[]{instance\_id,bbox,group,pair\_id,abnormal{flag,type,confidence,review}}/rendered{overlay\_png,crops\_dir}/audit；`POST /batch {dir}`；`POST /review/{id}`（人工复核审计回写）；`GET /result/{id}`、`GET /models`。默认 8089。

* **A2A Card**：name=`karyotype-review-assistant`；skills=\[analyze\_slide, batch\_dir, get\_result, review\_write 人工复核，sdpc\_export\_cells]；endpoint=http://host:8089；定位「辅助 + 人工复核」，非自动诊断。

* **KeeCo 目录条目**：「染色体核型分析辅助智能体」；provider=`ai4s`；模型策略 = external-private。

* **接入要点**：① 官方 SDPC 数据链依赖系统 libde265（HEVC 瓦片解码）+ numpy（无条件 import，与零依赖声明唯一矛盾）—— 远端部署须明示取舍；② fixtures 为合成小鼠核型（2n=40），expected 参数须按玻片物种配置，与官方人类 46 条口径不同；③ 无真实检测模型、自承未达可报告 F1—— 卡片必须定位为辅助 + 人工复核，不能写成自动诊断。



***

## 4. 插件 A2A 接入机制设计

### 4.1 总体架构（形态选择）



```
┌────────────────────────── KeeCo 桌面受信宿主（本地后端） ──────────────────────────┐

│  apps/api/src/local-entry.ts 装配                                                    │

│  ├─ 新插件：keeco-ai4s-connection（Cordis 工厂）                                     │

│  │   ├─ discovery：9 个服务定义（serviceId/name/aliases/skills/baseUrl）＋端点探测     │

│  │   ├─ setup：baseUrl 前缀 / Bearer token / 模型选项（external-private 默认）        │

│  │   ├─ run/status/reconcile 三件套（复用 createConnectionPlugin 模板）              │

│  │   └─ HTTP A2A 1.0 client（参考 openclaw-host.ts，拆掉 spawn/所有权验证）           │

│  │        └─ POST {baseUrl}/a2a/v1  JSON-RPC：SendMessage/GetTask/ListTasks/CancelTask│

│  ├─ 授权链（复用）：capability + permissions.assertCall + accountId 解析              │

│  ├─ 活动/审计（复用）：external\_agent\_calls / external\_agent\_activities              │

│  └─ 会话 @提及 + 共享时间线投影（复用）                                               │

└──────────────────────────────────────────────────────────────────────────────────────┘

&#x20;       │ HTTP A2A（Bearer token，端点探测 / 健康检查）

&#x20;       ▼

┌──────────────── AI4S 侧（9 个独立 Python 进程，各自 serve） ────────────────┐

│  每项目：serve.py（7 个已有；01/06 新建薄包装）+ A2A 适配层（需新建）：      │

│  GET  /a2a/agent-card.json → Agent Card                                    │

│  POST /a2a/v1             → JSON-RPC 2.0（SendMessage/GetTask/...)          │

│  任务 = 调用各自既有能力（02 /diagnose、07 /schedule、03 /analyze ...）      │

│  数据根：远端 /data/opc赛事（经路径映射表注入，不硬编码 d:\lel\_work）        │

└───────────────────────────────────────────────────────────────────────────────┘
```



* **形态**：KeeCo 作为 A2A client 调用 AI4S 服务（「接入现有服务」）；KeeCo **不 spawn、不接管** AI4S 进程，服务生命周期自管，KeeCo 侧做端点可达性探测与断线对账。

* **治理档位**：首期「接口级接入」—— 身份、输入 / 输出、调用 / 状态与服务边界可观察；对端内部行为不可强制约束（如实记录为对端自报）。不承诺工具审批、费用硬上限、可靠停止、数据已删除。

* **不采用**：进程引擎层（`IsolatedStdioHost`/`spawnProtocolProcess`/`nativeDesktopProfile` 均 macOS only 且 spawn 语义不匹配）；托管运行（独立决策点，本期不做）。

### 4.2 Provider 形态与枚举设计

**主推方案（推荐）**：新增**一个** provider 枚举值 `ai4s`（一类传输适配器：HTTP A2A 到自管 Python 服务），9 个智能体作为该 provider 下的 **9 个服务定义行**（每条含 `serviceId`（协议别名，如 `laser-health-monitor`）、name、aliases、skills、baseUrl、entry 命令）。目录页展开为 9 行（每行 `provider='ai4s'` + 服务别名，复用 `ExternalAgentAvailability.aliases[]` 字段）；@提及解析为 `@ai4s-<service>` 别名；`run` 工具在被选服务间路由（工具 schema 增加 service 参数 —— 小改）。

理由：



* 一个传输适配器（client 形态完全一致），一套 setup（baseUrl 前缀 + token + 模型策略），一次授权面管理；

* `agentKey`/`serviceId` 维度与 `protocol-a2a` 的 agentKey 概念对齐；

* 避免 9 个枚举值 + 27 个工具 + 9 套 library reader 的膨胀。

**备选方案**：9 个独立 provider 值（`ai4s-laser-health-monitor` … ），每值一个 capability 插件实例 —— 机制上最贴现有「一个 provider 一个连接插件」结构（`local-entry.ts` 已用循环装配多个 `createDesktopAgentCordisPlugin`，可类比循环装配 9 个工厂实例），但枚举、装配、工具与状态行数量膨胀。

> **实施决策（2026-11-03，代码核验后修正）**：落地采用备选路线 —— 9 个独立 provider 值。代码证据：`packages/plugins/src/builtin/external-agents/index.ts` 的 `createConnectionPlugin` 共享授权校验含 `capability !== external..run`（selected 取自 `sessionContext.externalAgent`），capability 名必须与会话选择值严格一致；单一 `ai4s` provider 需侵入共享校验逻辑（capability 命名规则），9 值方案对共享授权逻辑零侵入，且 `session-inputs`、`capability-permissions-core`（从 enum options 派生 `external:` 能力键）、`presentation`、路由参数校验均为泛型消费，追加枚举值自动生效。provider 值/服务名/端口：`ai4s-laser-health-monitor`/laser-health-monitor/18001、`ai4s-steel-fault-diagnosis`/steel-fault-diagnosis/18002、`ai4s-multiagent-verification`/multiagent-verification/18003、`ai4s-market-regulation`/market-regulation-patrol/18004、`ai4s-equity-valuation`/equity-valuation-advisor/18005、`ai4s-space-data-quality`/space-data-quality-auditor/18006、`ai4s-capacity-scheduling`/capacity-scheduler/18007、`ai4s-impeller-process`/impeller-process-advisor/18008、`ai4s-karyotype`/karyotype-review-assistant/18009（01..09 顺序）。

**必须的代码改动点**（标注「需新建」，均以现有文件为准）：



1. `packages/contracts/src/external-agents.ts`：`externalAgentProviderSchema`（现 L16 z.enum 10 值）追加 `ai4s` + `externalAgentNames` 追加映射 ——**需新建**。

2. `packages/plugins/src/builtin/external-agents/discovery.ts`：新增 `ai4s` 的 9 条定义（照抄 `externalAgentDefinitions` 结构；「安装探测」语义替换为「端点可达性探测」）——**需新建**（结构可复用）。

3. `packages/plugins/src/builtin/external-agents/`：新文件（或 index.ts 扩展）`createAi4sCordisPlugin`（内部调 `createConnectionPlugin`，提供自己的 `create()` 连接对象实现 run/status/reconcile；run 内走 HTTP A2A client）——**需新建**（模板已实现）。

4. `packages/plugins/src/builtin/external-agents/setup.ts`：`ExternalAgentSetup` 表单承载 baseUrl/token/model（authMode 'api-key'/'keeco' 字段现成）——**半复用**。

5. `apps/api/src/local-entry.ts`：装配新工厂（桌面入口）——**需新建**（装配模式现成）。

### 4.3 9 个智能体在 KeeCo 中的「自动创建」机制

对齐现有「定义 → 扫描 → 目录行 → 授权」链路，9 个智能体**随插件装配自动入目录**，不需要用户逐一手工添加：



1. **定义内置**：插件携带 9 条服务定义（serviceId/name/skills/baseUrl 默认值 /entry）。

2. **扫描（自动）**：桌面启动后 `scan()` 对每个定义做端点可达性探测（`GET {baseUrl}/a2a/agent-card.json` + 卡片校验：protocolBinding=JSONRPC、protocolVersion 1.x、url 指向 /a2a/v1—— 校验逻辑复用 `openclaw-host.ts` 的卡片校验段）→ 产出 9 行 `ExternalAgentAvailability`（state：connection-required → configuration-required → authorization-required → available）。

3. **启用（用户明确授权）**：用户在「能力 → 智能体」入口看到 9 行；对要用的服务填写 setup（baseUrl、token、模型策略），KeeCo 侧密封存储 token（复用 `setup.ts` 的 `SecretsAccess.seal` 模式）。

4. **目录条目与身份**：每个智能体条目获得**后端分配的 UUID v7 实体 ID**（`newEntityId()`，KeeCo 自有实体一律后端分配）；`provider='ai4s'` + `serviceId` 是协议别名，**不是实体 ID**；条目命名按业务职责（激光器健康监测智能体…），不使用 AaaS/aaas 命名。

5. **授权**：用户开启对应 capability（设置 → 能力与授权）→ run 绑定 `binding.tools[]` 含该 capability → 执行时 `permissions.assertCall` + accountId 解析（复用现有授权链）。

6. **会话使用**：输入框 `@ai4s-<service>`（或 `@<中文别名>`）选择执行者；同一任务一个执行者；禁用项不能通过粘贴提及文本绕过（复用共享提及组件约束）。

> 说明：上述「目录行」是现有 
>
> `ExternalAgentCatalog`
>
>  外部智能体目录的语义；AGENTS.md 所述 AgentCatalog/AgentGrant 为设计目标治理模型，外部侧当前代码以 capability + assertCall 消费授权（通用 AgentGrant 闭环
>
> **未验收**
>
> ，见 §5 与风险清单）。

### 4.4 与现有机制的复用映射表



| 现有机制                                                          | 复用方式                                                   | 状态   |
| ------------------------------------------------------------- | ------------------------------------------------------ | ---- |
| `ExternalAgentProvider` 枚举                                    | 追加 `ai4s`（或 9 值）                                       | 需新建  |
| `ExternalAgentAvailability` 目录行                               | 9 行照抄结构；探测语义换端点                                        | 半复用  |
| `ExternalAgentSetup`（baseUrl/authMode/model/sealed\_key）      | 直接承载 HTTP 端点配置                                         | 可复用  |
| `createConnectionPlugin` 三件套（run/status/reconcile + 授权链 + 幂等） | 新 provider 提供自己的 create () 连接对象                        | 可复用  |
| `ExternalAgentLibrary` 只读历史                                   | 算法型无状态任务为主，延后                                          | 暂不需要 |
| `external_agent_calls/activities/threads` 存储                  | 按 provider 隔离开箱可用                                      | 可复用  |
| 模型内容策略（external-private /keeco-gateway）                       | AI4S 默认 external-private                               | 可复用  |
| `A2AOutboundService` peer 治理（批准 peer + 密封凭据）                  | 备选：9 个内部服务也可纳入 peer 治理；首期建议轻量 client                   | 可选   |
| `model-relay.ts`                                              | **不可用**（面向 KeeCo spawn 的本地进程，loopback 注入）              | 缺口   |
| 进程执行引擎                                                        | 不适用（HTTP 形态，Windows 拒绝 spawn 引擎）                       | 不用   |
| `protocol-a2a` 入站 server                                      | **不可直接用于 Python 服务**（绑 KeeCo AgentRunService）；仅作协议契约参照 | 参照   |

### 4.5 AI4S 侧 A2A 适配层规范（需新建）

对每个项目（7 个在现有 serve.py 上扩展，01/06 新建）：



1. **A2A 端点**（挂在现有 `ThreadingHTTPServer` 或新建薄包装）：

* `GET /a2a/agent-card.json`：Agent Card（name/description/skills/url=`<baseUrl>/a2a/v1`/protocolBinding=`JSONRPC`/protocolVersion=`1.0`/defaultInputModes=\[text]）。

* `POST /a2a/v1`：JSON-RPC 2.0，方法 `SendMessage`（入参 text + messageId，同步任务可 returnImmediately + 由 KeeCo 轮询 `GetTask`）、`GetTask`、`ListTasks`、`CancelTask`（不支持时如实声明 not-supported）。

1. **任务与超时设计**：同步短任务（02 单条 <1ms、01 回放 7s、03 单专题 1.1–3s）可一次返回终态；**07 排产 / 重排（20–60.5s）、05 批量（43s）须 >120s 超时或走异步 taskId + 轮询**；**06 单集 ≤3h 明确异步**（KeeCo 侧按任务状态机 submitted→working→completed/failed/canceled 轮询，轮询间隔 2.5s 级，对齐 openclaw-host 客户端模式）。

2. **幂等**：客户端携带稳定 messageId（复用 `stableSubmitKey` 思想）；AI4S 侧对重复 messageId 返回同一任务（幂等键实现参照 `protocol-a2a/src/mapping.ts`）。

3. **产物契约**：文本型结果内联 JSON（各项目输出结构即为结果契约，见 §3）；**文件产物**（05 xlsx 底稿、09 overlay\_png、07 views html、03 evidence 回链）经 KeeCo 文件执行端口审批后落盘到授权目录，或由服务返回受控产物引用 —— 不向服务授予原项目目录全权。

4. **数据路径映射**：统一配置表「远端 `/data/ai4s_code/...` ↔ 项目相对路径 ↔ KeeCo 注入的数据根」，**禁硬编码&#x20;**`d:\lel_work`；数据根经 setup / 连接配置注入。

5. **fixtures 边界**：推理 / 服务包**不得包含** `ground_truth.json`、`eval.py`、`tests/`、`fixtures/_build.py`（评估旁路，07 的 GT、08/09 的 GT 均由 \_build.py 生成，仅评估可读）；镜像 / 产物打包时显式排除。

6. **端口管理**：9 服务统一分配互不冲突的端口（现有默认：02→8080、03→8000、04→8000、05→8055、07→8077、08→8088、09→8089，**03/04 冲突**）；建议桌面本地统一 `18001–18009` 段 + 启动时占用探测，端口冲突时报错而非静默占用。

### 4.6 模型内容策略与凭据



* **推理 / 评分 / 服务链路**：9 项目全部纯算法、零模型调用 → **无 DLP 面**，策略标注 `external-private`（模型权威 = external-private）即可；不涉及 KeeCo 模型网关。

* **agent.py 文案层**（9 项目都有，多角色 LLM 交接）：默认走 AI4S 自有网关凭据（`ai4s_code/agentkit/llm.json`，内含真实 API 密钥）→ 按 `EXTERNAL_AGENT_MODEL_CONTENT_POLICY` 处理：**external-private + DLP 未覆盖提示**（符合「外部框架用自己的模型和凭据」）；若用户要求文案层改走 KeeCo 模型网关（keeco-gateway），需**新建凭据下发通道**（`model-relay.ts` 的 loopback 注入对远程服务不可用；`protocol-a2a` 出站凭据 vault 是现有最接近的机制）。

* **密钥纪律**：llm.json 密钥不得进入 KeeCo 配置导出、日志或交付文档；以环境变量 `AGENT_LLM_*` 覆盖为接入配置项。



***

## 5. 「能正常结合 KeeCo 使用」可验证行为清单

按 sequencing 阶段二与 admission 契约逐项标注：**现有设施已提供 / 需新建 / 存在缺口（未验收）**。



| # | 行为                                           | 标注           | 说明与证据                                                                                                                                                                                               |
| - | -------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 | **发现与列示**：9 个智能体在目录中出现、状态可见、可刷新              | 部分现有 + 需新建   | 目录行 / 状态机 /aliases 现成（`ExternalAgentAvailability`）；需新建 9 条定义 + 端点可达性探测（替代可执行文件探测）                                                                                                                   |
| 2 | **鉴权与授权**：谁能调用、调哪个服务、以什么身份                   | 部分现有 + 缺口    | capability + `permissions.assertCall` + accountId 解析现成；**通用 AgentGrant 闭环未验收**（enterprise-control-runtime 已核查缺口）；AI4S 服务自身零鉴权，连接层须加 Bearer token（需新建）                                               |
| 3 | **任务委派**：会话选择执行者、下发最小任务包、幂等去重                | 现有（模板）+ 需新建  | 三件套 run 工具 + 幂等 digest + 意图持久化现成；HTTP A2A client 连接对象需新建；任务文本与本次输入逐字一致（现有约束）                                                                                                                        |
| 4 | **状态与产物交换**：任务状态、流式事件、结果与文件产物进入共享会话          | 部分现有 + 需新建   | 活动投影 / 任务状态映射现成（external\_agent\_activities、presentation）；需新建 AI4S 产物契约映射（predictions/agent\_session/xlsx/overlay 字段 → 展示）与文件产物审批落盘路径（05 xlsx、09 overlay 等）；SSE 流式可延后（轮询即可满足）                       |
| 5 | **取消 / 恢复**：取消请求、未知结果纪律、断线对账                 | 部分现有 + 需新建   | 出站 cancelTask/verify/ 对账现成；AI4S 侧 A2A server 需实现 CancelTask（不支持则如实标注）；同步批处理任务「无恢复语义」如实标 not-supported；06 长任务按 taskId 续查                                                                             |
| 6 | **审计与证据**：三类事实分别记录、完成判定有账本依据                 | 现有 + 需新建映射   | `evidence:'external-agent-reported'\|'keeco-observed'` 现成；AI4S 自带 audit 字段（01 audit 块、04 audit jsonl、05 audit.json、07 evidence\_refs）映射为对端自报证据（需新建映射表）；完成判定以本 Run / 本 provider / 本会话 completed 记录为准 |
| 7 | **模型内容策略**：external-private vs keeco-gateway | 现有 + AI4S 特例 | 两常量与提示现成；AI4S 推理零模型（无 DLP 面）；agent.py 文案层默认 external-private（AI4S 自有网关凭据）；keeco-gateway 需新建凭据下发通道                                                                                                   |
| 8 | **异常与生命周期**：服务不可达、端口冲突、断线重连、重启对账             | 需新建          | AI4S 服务自管生命周期，KeeCo 侧端点健康探测、端口统一分配与冲突检测、断线对账（复用出站对账逻辑）；进程引擎不适用（明确不用）                                                                                                                                |
| 9 | **能力声明真实性**：只发布确实支持的能力                       | 现有纪律 + 需声明   | 各项目能力声明须如实（07 未达 B0、03 证据精确率低、04 视觉 INCONCLUSIVE、09 未达临床 F1、06 数据未本地验证）；eval/train 不包装为生产 skill                                                                                                     |



***

## 6. 风险与缺口清单（显式）



| #   | 风险 / 缺口                                                                                                              | 等级     | 处置                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------- |
| R1  | **01/06 无 serve.py、01 无 Dockerfile**：A2A 包装需从零建                                                                      | 高      | 阶段 B 新建薄包装；01 包装 `Model.predict(packet)`，06 包装 CLI 批处理（含异步化）           |
| R2  | **远端 3.8.10 约束 vs 项目 Dockerfile 3.12/3.14 基线**：代码语法审计通过（stdlib + future annotations），但 09 的 numpy 硬依赖是唯一与「零第三方依赖」的矛盾 | 高      | 09 明确取舍（装 numpy / 放弃 SDPC 细胞导出）；其余按 3.8.10 兼容运行；Dockerfile 基线与远端环境分离说明 |
| R3  | **端口冲突**：03 与 04 默认同占 8000；多服务同机运行                                                                                   | 中      | 统一 18001–18009 段 + 占用探测（§4.5.7）                                        |
| R4  | **数据路径映射与本地无数据**：官方数据约 249G 驻留远端 `/data/opc赛事`；本地 Windows 无任何赛道数据；06 的 245G 解包后磁盘临界（/data 余量约 467G）                  | 高      | 数据根经配置注入 + 路径映射表；端到端验收在远端进行；本地仅以合成 / 小样验收接口契约                          |
| R5  | **推理禁读 fixtures 边界**：ground\_truth.json 等真值不得进入推理 / 服务包                                                              | 高      | 打包显式排除 GT/eval/tests/\_build.py；隔离验收核对                                 |
| R6  | **09 SDPC 专有格式**：索引表未公开、解析可用性未解决 + libde265/numpy 依赖                                                                 | 高      | 前置逆向只读解析器；接入前以合成 fixture 验收，卡片定位辅助复核                                   |
| R7  | **06 无法本地运行**：245G 数据集仅远端                                                                                            | 高      | 需远端执行通道（或先以合成数据验收接口与结果契约）                                              |
| R8  | **服务零鉴权**：全部 serve.py 无认证                                                                                            | 高      | 连接层 Bearer token（KeeCo 侧签发 / 配置），不依赖服务改造鉴权                             |
| R9  | **能力声明如实**：07 未达 B0 质量基线、03 证据精确率低、04 视觉 INCONCLUSIVE、09 未达临床 F1                                                     | 中      | 卡片 / 目录描述与验收记录随条目保留；不宣称端到端达标                                           |
| R10 | **eval/train 不得包装为生产能力**：02 train.py、03 /eval、各 eval.py 均为评估旁路                                                       | 中      | 工具暴露白名单只含推理能力                                                          |
| R11 | **08 /model 吃服务器本地路径**：需路径白名单 / 挂载约定                                                                                 | 中      | 只读挂载远端 STEP 目录 + 路径校验                                                  |
| R12 | **模型凭据**：llm.json 含真实 API 密钥；keeco-gateway 需新建凭据下发通道                                                                 | 中      | 默认 external-private；密钥不入配置导出 / 日志 / 交付物                                |
| R13 | **Windows 无进程引擎可用**：spawn/OS 隔离引擎 macOS only                                                                         | 低（已规避） | 采用纯 HTTP client 形态，不使用进程引擎                                             |
| R14 | **A2A 契约自实现**：protocol-a2a 入站 server 不能直接给 Python 用，AI4S 侧需按契约自实现 server 端                                           | 中      | 以 §4.5 规范 + `protocol-a2a` 代码为契约参照实现；验收走真实互操作                          |



***

## 7. 分阶段实施计划（对齐 2026-10-20 sequencing 阶段二「桌面端非侵入外部协作」）

> 状态标注：
>
> **已实现**
>
> ＝当前代码 / 文档已有；
>
> **设计中**
>
> ＝本分析定稿；
>
> **需新建**
>
> ＝尚未实现；
>
> **未验收**
>
> ＝实现存在但未通过验收。



| 阶段           | 内容                                                                                                                                                                                                                                                                                   | 涉及方          | 状态                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ----------------- |
| A. 机制定稿      | 本分析文档：形态（接入现有服务 / 接口级）、provider 设计（§4.2）、A2A 适配层规范（§4.5）、行为清单（§5）、风险（§6）                                                                                                                                                                                                             | 设计           | 设计中（本文档）          |
| B. AI4S 侧适配层 | ① 01/06 新建 serve.py + A2A 端点；② 其余 7 项目 serve.py 增加 `GET /a2a/agent-card.json` + `POST /a2a/v1`（JSON-RPC：SendMessage/GetTask/ListTasks/CancelTask）；③ 统一端口 18001–18009 + 占用探测；④ 08 先跑 `fixtures/_build.py`、09 构建 GT 与解析器决策、07 数据已就位；⑤ 数据路径映射配置（远端 /data ↔ 项目相对路径）；⑥ 打包排除 GT/eval/tests | 9 项目         | 需新建（部分薄包装 / 端点改造） |
| C. KeeCo 侧插件 | ① `contracts/external-agents.ts` 枚举 + 命名追加；② discovery 9 条服务定义 + 端点探测；③ `createAi4sCordisPlugin` 连接工厂（HTTP A2A client，参考 openclaw-host 拆 spawn）；④ setup 表单（baseUrl/token/model）；⑤ `local-entry.ts` 装配；⑥ 目录 9 行 + 会话 @提及 + run/status/reconcile                                       | KeeCo        | 需新建（模板 / 链路已实现）   |
| D. 授权与使用闭环   | ① capability 授权链消费（开启→绑定→assertCall）；② 文件产物落盘审批（05 xlsx、09 overlay 等）；③ 活动投影与审计三分类（external-agent-reported /keeco-observed）；④ AI4S 自带 audit 字段映射；⑤ 断线对账                                                                                                                              | KeeCo        | 部分现有 + 需新建        |
| E. 桌面验收      | 按 sequencing 阶段二验收清单逐项：发现→卡片校验→用户启用→任务授权→持久意图→委托→查询 / 更新→产物校验→对账；A2A 负责其声明任务、不冒充；云端 Web 不在范围；**真实模型联调（agent.py 文案层，禁 mock）**；隔离验收（临时 SQLite schema、独立附件目录、cookie/profile，结束清理）；每项标 通过 / 不支持 / 未验证                                                                                    | KeeCo × AI4S | 未验收               |
| 后续（独立决策点）    | 托管运行档位（把算法包放进受控宿主）、keeco-gateway 凭据通道、peer 治理升级（A2AOutboundService + 批准 peer）、远端执行通道（06）                                                                                                                                                                                             | 视用户决策        | 未开始               |

**三个统一的端到端验收目标**（原文对齐）：同一任务由原生与至少一个 AI4S 智能体分别在授权范围内处理；切换执行来源后保持身份与任务关联、复用 KeeCo 权威记忆与版本；授权撤销后新访问与派发被阻断；AI4S 返回的写入经同一 owner 校验；所有执行与数据变更在共享界面可追溯。



***

## 8. 验收建议



1. **隔离验收**：使用独立测试数据库临时 schema、独立附件目录、独立 cookie 与宿主 profile；验收结束清理；不向日常共享库写入 batch\*/probe/fixture 实体，不覆盖品牌 / 登录 / 模型配置（AGENTS.md「本地运行约定」）。

2. **真实模型约束**：涉及模型调用的故障复现、联调、回归与验收必须真实调用模型（agent.py 文案层走 AI4S 网关或 KeeCo 网关的真实调用），禁止 mock/stub/ 脚本化模型 / 预录响应；模拟协议测试与真实互操作测试分开记录。

3. **逐项边界记录**：行为清单（§5）每项标「现有设施已提供 / 需新建 / 存在缺口」，验收逐项标「通过 / 不支持 / 未验证」；协议接通 ≠ 验收通过；未验收能力不在产品界面展示为可用。

4. **数据就绪前提**：01/02/03/04/05/06/09 端到端验收须在数据就绪的远端 `/data` 环境进行（或先以合成 / 小样数据验收接口契约与结果结构，并在验收记录中如实区分）。

5. **不夸大**：07 质量边界（未达 B0）、03 证据精确率、04 视觉 INCONCLUSIVE、09 临床 F1 未达标、06 远端数据验证状态，均须随条目与交付记录保留。



***

## 附：来源与证据索引

### KeeCo 侧源码（2026-11-03 工作区）



* `packages/contracts/src/external-agents.ts`（L16 `externalAgentProviderSchema`；内容策略常量；`ExternalAgentAvailability/Setup/Catalog/Library/Activity` 类型）

* `packages/protocol-a2a/src/`（card/http/server/client/mapping/store/peers/peer-credentials/authz/types/plugin）

* `packages/plugins/src/builtin/external-agents/`（index.ts `createConnectionPlugin`；discovery.ts；setup.ts；catalog-plugin.ts；openclaw-host.ts；model-relay.ts；native-acp\*.ts；README.md）

* `packages/agent-runtime/src/execution/`（direct-external、process-host、isolated-host、protocol-process、native-desktop-profile、opensandbox）

* `apps/api/src/local-entry.ts`（桌面装配）、`apps/api/src/a2a.ts`（A2A 协议插件生产装配）

### KeeCo 设计文档（docs/plans/）



* `2026-10-20-agent-control-sequencing-design.md`（阶段划分与桌面验收清单）

* `2026-10-15-heterogeneous-agent-admission-design.md`（接入形态三分类、治理档位、能力事实逐项）

* `2026-10-20-external-agent-discovery-mentions.md`、`2026-10-21-external-agent-presentation-design.md`、`2026-10-21-native-agent-library.md`

* `2026-10-15-enterprise-agent-control-runtime-design.md`（缺口清单）

* `2026-10-13-iam-federation-agent-authorization-design.md`、`2026-10-17-builtin-agent-tools-mcp-design.md`、`2026-10-28-agent-system-product-plan.md`、`2026-10-28-secure-peer-connectivity-design.md`

* 仓库根 `AGENTS.md`（前端 / 本地运行 / 数据身份与密码学 / 产品与架构原则）

### AI4S 侧



* `ai4s_code/BOOTSTRAP.md`；`ai4s_code/agentkit/{llm.py,team.py,llm.json}`；`ai4s_code/分析文档/00–12`

* 9 项目源码（`ai4s_code/projects/01–09` 的 README/agent.py/serve.py/run.py/config.py/eval.py/Dockerfile/fixtures/tests）

### 本文分析的工作产物（工作区）



* 子代理深度分析：`ai4s_projects_01-03.md`、`ai4s_projects_04-06.md`、`ai4s_projects_07-09.md`、`ai4s_track_synopsis.md`、`keeco_external_agent_infra.md`、`keeco_design_docs_synopsis.md`（路径见各子代理 artifacts/ 目录）