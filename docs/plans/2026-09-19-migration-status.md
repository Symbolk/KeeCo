# 2026-09-19 阶段验收账本

来自当前源码及验证报告的只读复核。范围为总计划 S0—S4、P00—P25、O01—O08；不是按包数计算的完成率。早期完整通过记录见 `docs/verification/2026-09-19-takeover.md`，后续修改后的最新全量检查尚未通过（见接续记录），不能据旧测试总数推出当前质量或业务迁移完整性。后续执行范围见 `2026-09-19-migration-dispatch.md`。

## 最新验收增量（13:03）

- MCP 根 53/53、WebSearch 根 37/37、标准安装根 87/87，均含独占 PG。
  ACP 根 33/33；正式迁移 0038/0039 已验证从 37 条基线上升级并保全旧行。
- 局部绿色后，独立审查仍复现 WebSearch 编码密钥泄露/旧 ACL 使用，以及
  P07 未授权读取、detached 后代漏清理、祖先目录替换越界。均已明确回派
  原任务修复，不能宣称不受信插件可用。
- ACP 接续 H2、E01 H1/R、P01c、A2A 生产、Cursor 隔离修复、ZCode Office、
  Kimi 转换、Codex 非模型计量/安全修复/独立审查同时推进；完整分工及证据
  见 [第十八轮](2026-09-19-migration-dispatch.md#第十八轮根验收真实安全反例与目标接续1303)。
- 最新全仓 check 于 13:02 在 lint 退出 1，共 16 项在途错误；
  `/tmp/keeco-integration-1303-check.log`。未进入类型/全量测试/构建。

## 前次验收增量（12:35）

- P25d 标准格式五文件 root 独立 **71/71**；静态导入、真实目录读取、导出
  已实现，平台安装与制品/运行接线未完成。见 [格式报告](../verification/P25d-format.md)。
- M01b review2 两文件 root 独立 **31/31**，包括两个真实 PG 隔离场景；
  按当前 applyPlan 入口复现并发修改与 completed 缺行，均正确拒绝。仍有
  parameter_policy/model_spec_id 等完整迁移缺口，不能关闭 P22/P23。
- A2A review4 四项独立边界探针通过，PG 五文件 86/87，剩余为 fixture
  context 复用错误，原 writer 正在生产适配目标中修正；不关闭 P25b。
- E01 review7 正常交付后独立复核发现 proof/open/close 的截止与 late reader
  清理问题，需先修后进 H1/R。Cursor 已接续长期隔离宿主/工作区完整目标；
  MCP、WebSearch、转换等目标持续并行。详见 [第十六轮](2026-09-19-migration-dispatch.md#第十六轮已交付项独立验收与下一完整目标1235)。

root 于 12:36 重跑 `npm run check`，仍在 lint 退出 1：Office 13、ACP 5、
WebSearch 2，共 20 项。日志 `/tmp/keeco-integration-1237-check.log`
（文件名 1237，实际执行时间 12:36）。这些领域仍在编辑，未进入类型、全量测试
和构建；局部通过不替代阶段门禁。

## 阶段门禁

| 阶段    | 可复用证据                                           | 退出尚缺                                                                                                                        |
| ------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| S0 / G0 | 官方 Cordis 原生装配；静态清单；干净应用镜像限定快照 | 当前完整 check、逐接口/字段/旧工具销账、最终镜像重建、平台矩阵、守卫剩余反例、文档一致性                                        |
| S1 / G1 | PG 账本/outbox/检查点/恢复、协作/WS、模型协议测试    | 真实主体和发布配置、DB→模型→工具闭环、有界并发/续租/取消、独立 worker、全部协作模式、F1—F4 联合故障证据                         |
| S2 / G2 | 身份会话、模型目录/授权/计量、插件/技能/发布领域     | 企业租户组织授权、participant 读隔离、完整模型接口、真实渠道、生态运行互操作、原页面逐域验收、隔离数据对账、SDK/version profile |
| S3 / G3 | Document/制品、本地存储、知识/记忆/Matter 部分       | Office 16 工具、五渠道、其他产品、自动化、审计、多副本/对象存储、容量公平性、首批 OS 安装升级恢复                               |
| S4 / G4 | 计划要求                                             | 切换/退役手册、隔离迁移与恢复演练、单写切换、观察期、全部 Go 资产退役、新环境全量运行证据                                       |

## 逐域剩余账本

| 任务            | 已有部分                                                       | 必须继续交付或证明                                                                                                   |
| --------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| P00 / O02       | 根 Cordis、Monitor/Agent Context 插件                          | 全域插件入口与依赖、失败初始化、资源所有人确认释放；foundation 回调不代表资源已清理                                  |
| P01             | 密码/PG 会话、注销改密、双 WS 存续复验                         | 每次 Run 主体、企业组织/权限码、participant 读隔离、其他长连接撤权；独立 P01 总报告                                  |
| P02             | 调用账本、transcript、声明工具准入、恢复反例                   | E01 持久授权、发布绑定；真实取消/有界并发/续租/跨实例                                                                |
| P03 / P04       | 模型目录/路由/grant/密文、HTTP/SSE 协议适配测试                | 真实用户和同次解析绑定、旧 revisions/specs/route-graph 等接口、真实供应商、流式消费与取消、非语言能力、数据/密文对账 |
| P05 / P06       | 外层/分支账本、幂等、恢复、REST/双 WS、会话撤销                | 发布配置、真实并行、完整 input/approval/plan 命令和模式、Document 回执、成员撤权、原页面重连回放                     |
| P07             | 进程树关闭与 macOS Seatbelt 证据                               | Linux 目标隔离、CPU/内存配额、实际 OS 矩阵；未支持平台保持拒绝                                                       |
| P08 / P09       | Redis 原语、API Key、decimal 计量/outbox                       | 实际消费者关闭/故障、推理入口消费、流中断配额回冲、费用对账及 flusher 故障                                           |
| P10 / P11       | 安装状态机、受信 Cordis 激活端口、静态生态导入、技能修订       | 真实模块表、制品/签名链、重启激活、不受信宿主接线、技能字节、标准 Skills/MCP 运行                                    |
| P12             | 编写/候选/批准/发布/配置/workflow 领域                         | 真实依赖 resolver、安装 release pin、运行消费模型工具技能、两 Agent 不同配置、模式语义；旧“收官”不覆盖这些缺口       |
| P13             | 元数据、FsBlobStore、授权上传下载                              | 原 agent-attachments REST 契约、对象存储、多副本、大文件、字节与元数据联合备份恢复、GC 调度                          |
| P14             | Document 当前 49 项含 12 PG 全通过；PPTX 内核 97 项            | Office review2：worker 导入/释放与工具授权待修；16 工具、多格式、协作 version_events、原页面/视觉验收与字节迁移      |
| P15             | 通知/inbox/outbox/registry/webhook/ASR 基础                    | 五渠道真实适配、授权收发、持久消费者、真实 ASR 上游                                                                  |
| P16             | 知识/记忆/工作台，Matter a+b                                   | relations/Goal binding/reentry/event waits/Goal checkpoint 权威、真实检索引擎与旧字节迁移                            |
| P17 / O05 / O06 | 执行领取与租约基础                                             | 独立 worker、有界消费者、续租/公平性/排空、occurrence/DST、双 worker/双 Gateway 故障                                 |
| P18             | Monitor 有界诊断插件                                           | 持久 audit、租户授权、结构化关联/脱敏、遥测告警和出口故障                                                            |
| P19 / O03       | 逐端点账本/AST 守卫、第五轮 43 项定向测试、3 个前端摘要        | 536 条逐域真实验收、公开 schema/SDK、原解析器契约、独立 e2e 与原页面验收；静态账本通过不证明业务兼容                 |
| P20             | 干净应用镜像构建/静态服务/依赖/停止/导出已验证限定快照         | 后续源码最终重建；compose/数据库接入、异机导入、个人/企业部署、真实 OS 与升级恢复矩阵                                |
| P21a            | 四文件 117 项内存/回环；当前 17/17 独占 schema PG 通过         | 真实权限、登录主机、生产 API 接线、模型/Agent 标签投影与原前端联调                                                   |
| P21b            | 未见独立实现证据                                               | websearch/fetch、旧 ACL、SSRF/DNS 重绑定/重定向及出口计量                                                            |
| P21c            | 未见独立实现证据                                               | evaluation/experimentation、数据集/运行/晋升/结算与历史对账                                                          |
| P21d            | 未见独立实现证据                                               | recruitment/business_case、实体/端点、隐私附件迁移                                                                   |
| P21e            | 未见独立实现证据                                               | conversion 任务/进度/结果/恢复和外部工具能力声明                                                                     |
| P22             | 身份迁移 CLI、模型导入、四份静态覆盖账本及 48 项测试           | 逐字段/ID/约束/decimal/密文/字节对账、可恢复批次、隔离演练、23 cmd/旧工具实际销账                                    |
| P23             | writer/file-source 盘点、切换/退役手册初稿                     | 所有写入方逐项核销、单写切换/恢复演练、Go 全资产退役与观察期证据                                                     |
| P24             | 执行目标契约                                                   | 设备服务端注册/短期授权/撤销/领取/回执与恢复；客户端 App 另期                                                        |
| P25a            | review3 方法版本纠偏；独立 28 项测试及 SDK 方法探针通过        | 静态符合性与同 SDK 方法探针不证明生产接线、完整领域映射或独立实现互操作                                              |
| P25b            | 五个出站反例复测通过；临时 PG 32 并发领取与重开通过            | review2 慢 SSE/回压待收口；review3 配置 schema 隔离与 PG 回归；生产主体/bootstrap 和独立对端                         |
| P25c            | 官方 SDK 1.4.0 已锁定安装，双角色编码已开始；七项 SDK 行为审查 | ACP Agent/Client stdio、多轮可信历史、权限、持久关联、实际隔离宿主与 CLI 接线                                        |
| P25d            | 旧静态 MCP 格式                                                | Agent Plugins 标准发现/导出、Skills、MCP stdio+Streamable HTTP Client                                                |
| P25e            | 未见独立 runner                                                | test:protocols、独立实现互操作、重启/多副本/撤权/未知副作用/容量                                                     |

O01—O08 与上述领域共用验收，不重复计数。O07 的共享事件读取必须保持逐订阅权限、游标和背压；O08 各模式与登录→发布→执行→工具→Document→计量→恢复必须逐条有证据。上下文当前字符预算不能当 token 预算、持久摘要或记忆召回完成。

## 独立故障门禁

范围保全：旧 OAuth、OTP/密码找回、品牌登录入口、组织同步、服务账号、跨租户选择和旧哈希兼容须逐接口/逐数据核对。旧 README 中“合理迁移、不迁移”的文字不构成本轮能力退役批准，现有 disabled 公告只表示当前不可用；P01/P19/P22 继续登记这些缺口，不能用关闭前端能力开关替代迁移。

- F1：执行意图/outbox 各崩溃点恢复；真实 worker/外部工具联合验收。
- F2：过期 attempt 回执仅归档，不推进当前代际；未知副作用不得盲重试。
- F3：多参与者回退屏障、屏障中退出及再次失败；不能只验证单 Run 内存状态。
- F4：资源实际释放失败/超时可见，不能以 Cordis 回调标记或已发取消请求认定完成。

研发、隔离 fixture、迁移 dry-run 和手册可以继续推进。共享旧数据 apply、真实渠道向他人发送、旧写入方停用、生产入口切换和不可逆删除须在可审阅结果明确后按原授权边界处理，不能为完成阶段标记而执行。

## P22/P23 接续盘点（源码只读证据）

旧仓 `TongminLAIC-AI-Platform` 当前 `backend/cmd` 有 23 个 `main.go`；全仓为 56 个 `main.go`、24 个 `go.mod`，含生产程序、插件、SDK 示例和 fixture，不能把文件数当生产制品数。`backend/migrations` 有 416 个 SQL 文件，包含表创建/重命名/删除，不能按 CREATE 次数推导存活表数。

`backend/internal/bootstrap/apiprocess/bundle.go` 有 16 处显式 backgroundTasks 注册，另有 `orchestration/module.go` 的附件解析恢复、Gateway 的 AsyncLLMPayloadCapture、运行模式租约续期及请求级异步写入。停写清单需逐项记录启动条件、权威表、外部副作用、排空与恢复。`tlaic-agent-dataize` 是一次性 plan/apply CLI，`tlaic-package-conformance` 是一致性检查 CLI，不应继续当常驻 worker 计数。

M01a 已交付 table/tool/writer/file-source 四份机器可读账本、cutover-runbook、retirement-register 初稿及源码扫描/校验 fixture；48 项定向测试已独立通过。1,090 个表历史候选的真实来源路径、摘要、事件迁移集已逐条核对，其中仅 418 条属于 production 集（live 371 / dropped 35 / temp 12，53 条待复核）。其他条目来自独立 snapshot/scratch 集，不与生产生命周期合并；这些数字不是真实数据库存活表快照。每项仍区分 discovered/mapped/implemented/fixture-verified/isolated-rehearsed/production-verified/retired，静态发现不等于数据迁移，退役建议不自动批准。

模型四表迁移可作为首个隔离演练切片，但现有 legacy-import 尚缺 schema 标识符校验、统一快照及批次 checkpoint；默认导入脚本直接读取 local.yaml 并 apply，不得作为本批入口。其修改需等 E01 释放 model-gateway 写入窗口后分派。演练使用唯一的测试 source/target 与所有权标记，验证 dry-run 零写入、断点续跑、幂等、源摘要漂移拒绝和 ID/FK/decimal/模拟密文字节对账，不运行共享旧库迁移。

## 11:36 接续校正

最新进度与证据见[第十轮分派记录](2026-09-19-migration-dispatch.md#第十轮并行接续与独立复核2026-09-19-1136)。P01b 权限治理与 M01b 模型隔离迁移已分派；E01、P21a、P25b、P14 继续修复。105 项限定通过、P21a PG 已复跑 17/17、Document 含 PG 49/49、A2A 56 项通过均只对应各自范围。当前全量 check 仍停在五项 lint，完整 S0—S4 尚未验收。

## 12:08 接续校正（覆盖此前当前状态）

- P25b review2+3 五文件 82/82 已由 root 独立通过，包含部署 schema 隔离和并发领取的真实临时 PG 测试；独立审查仍有四个归属/流清理反例，原会话已进入 review4。生产主体、bootstrap 与独立对端互操作仍未完成。
- E01 review6 四文件 86/86 独立通过；阻塞技能读取取消未生效，原会话进入 review7。生产工具注册和服务主体权威仍有缺口。
- M01b 已完成一致快照、显式 dry-run/apply、精度修复首版，root 两文件 24/24 含真实 PG 通过；原 Cursor 会话继续修并发覆盖、软删除/协议比较、完整对账及实际唯一约束验证。此前“尚缺入口与快照”的记录属于历史状态；当前缺口以独立报告为准，不据此关闭 P22/P23。
- P01b 独立审查已复现停用/模板/platform scope 和 HTTP 未认证处理问题，原编码仍在进行。Office 原 ZCode 会话已读任务并产出进行中报告，编译、完整工具与集成行为继续修复。
- ACP 新增字节上限与配置来源反例，可信历史/长期隔离 stdio 需要核心接点。最新全仓 check 在 lint 15 项失败，未进入后续门禁；本节所有通过数字都仅指注明的限定范围。

具体日志、会话和报告见[分派记录第十三轮](2026-09-19-migration-dispatch.md)。完整迁移目标保持开放，没有运行生产数据 apply、提交或发布。

## 2026-09-20 01:30 校正（覆盖 13:03 起的状态，root=Kimi）

- 全仓 `npm run check` 自 13:02 起首次转绿并连续保持（第二十轮 00:20、第二十一轮
  01:15 各一次，含 390 测试文件 2984 通过、构建、lint、format）；全量 vitest
  2515 通过 0 失败；`tsc -p tsconfig.tools.json` 0 错误。lint 阻断状态结束。
- 迁移已应用至 0049（0042—0049 本轮晋升：非模型计量/websearch/conversion/
  A2A/ACP/插件标准安装/MCP intents/MCP installed），开发库 db migrate 通过。
- 第十九—二十一轮交付：E01 执行绑定/history policy v2/C3 机器主体、P01c 服务
  账号与治理密钥、A2A 双向与独立互操作、ACP 双角色与 admission、P07-L macOS
  Seatbelt 出口/限额实测、Office 16 工具与 render 旧契约对齐、P21e 转换 PG
  全链路、P21b WebSearch 修复、非模型计量装配进 app.ts。P25d MCP 安装与调用
  链落地（真实 SDK loopback 证据）。
- 仍开放的关键前置：P01 资源授权端口（MCP/Office 执行器生产注册的硬前置，
  `StandardAuthority` 无生产实现）；ACP CLI stdio 与 P07-L bootstrap 无生产
  消费点；`trustedPluginExecutors` 生产注册表为空；WebSearch/Office 生产
  HTTP 装配未做；P15 真实渠道、P17 独立 worker、P18 持久审计、P19 逐端点
  真实验收、P21c/d、P23/P24/P25e 均未开始或未收口。
- 门禁判断：S0/G0 基本达成（基线可重现、全量检查连续绿）；S1/G1 过半
  （执行/隔离/协议层有真实证据，发布配置生产闭环、有界并发、独立 worker、
  F1—F4 联合证据仍缺）；S2/G2 早期（身份/目录/计量有域实现，企业组织授权、
  真实渠道、原页面验收未开始）；S3/G3 与 S4/G4 未进入。

## 2026-09-20 08:30 校正（第二十二轮后）

- P01 资源授权端口已交付并完成生产接线：0050 迁移应用；StandardAuthority /
  InstalledMcpPolicy 薄适配器、InstalledMcpOwner、StandardPluginService、
  执行绑定 services 活性端口均装入 app.ts；MCP 执行器按 config.mcp.servedPackages
  操作员声明注册（默认空=fail-closed）。`StandardAuthority` 无生产实现的硬前置
  已关闭。
- 新发现的关键前置（阻塞 CATALOG_ADMIN_ROLES 收编与 MCP 管理面）：
  **identity provisioning ↔ directory 同步缺失**——迁移后新建用户的角色不进
  identity_user_roles，目录判定对新用户静默 deny。下一轮最高优先级。
- 仍开放：MCP 管理面 HTTP、elicitation 决策端口、activationPrincipal 生产
  调用方（恒 null fail-closed）、ACP CLI stdio、Office 执行器与 HTTP 装配。
- 门禁：全量 vitest 2549 通过 0 失败；npm run check 退出 0。

- 第二十三轮收口（2026-09-20 晚）：P01c provisioning↔directory 同步交付回收
  （模型中断但落盘完整）；0051 回填迁移晋升并应用；CATALOG_ADMIN_ROLES 收编
  正式落地（目录 model.manage 判定、fail-closed、无第二权威）；root 修复
  42P01→42703 窄模式探测回归与两个 fixture 语义；补接 4 个 PG 文件镜像；
  construction 断言改确定性轮询（终态 succeeded）；恢复并行 writer 丢弃的
  边缘 CSP 头；台账再同步。门禁：vitest 2569 通过 0 失败、前端 2984/2984、
  npm run check 退出 0。详见 dispatch 第二十三轮收口节。
- RBAC 目标模型设计已落盘（docs/plans/2026-09-20-identity-rbac-target-design.md）：
  D1-D6 矩阵与权威决策、§7 ToB/ToC 双模式（默认 ToC + 企业识别码开通 ToB）、
  §8 五条用户体验路径与 personal 空间管控面裁剪清单。待所有者确认 Q1-Q3
  默认值后进入 D1/D2 矩阵修正卡（0052+）。

- 第二十四轮（2026-09-20 晚）：D1/D2 矩阵修正落地——0052 迁移（10 笔放宽、
  INSERT-only、幂等+存在性断言）已应用；常量与 pin 测试随动；knowledge 面
  改判 workspace.content.manage（等集语义切换）；实库验证 139 授权、10 笔
  逐条在册、只增不缩成立。顺带修复前端 NotificationsPage 测试缺 cleanup 的
  门禁抖动根因。门禁：vitest 2569/0 失败、npm run check 退出 0。
  下一步：D1 派生式常量重构（零行为变化的结构防漂移）。

- 第二十五轮（2026-09-20 深夜）：MCP 管理面 HTTP 落地——P25d 未做清单清零。
  elicitation 决策端口接通（InstalledMcpOptions.decisions 透传 + 生产
  McpInputDecisionRegistry，nonce 不出进程、abort/关闭兜底）；activationPrincipal
  结束恒 null fail-closed，从平台 actor + config.runtime.workspaceId 真实派生；
  新增 /api/v1/mcp/approvals（批准/撤销/列表）与 /api/v1/mcp/input-requests
  （驻车/决策）五条路由，全会话守卫 + 目录 mcp.approve 逐请求判定。owner 级
  elicitation 用例 + PG 拓扑 API 测试（幂等、连跑两遍绿）。门禁：vitest
  2574/0 失败、tsc tools 通过、npm run check 退出 0。详见 dispatch 第二十五轮节。
  下一步：ACP CLI stdio 功能轮；ToB/ToC 预备（Q1-Q3 仍待所有者确认）。

## 2026-09-20 深夜校正（第二十六轮，ACP CLI stdio）

- ACP CLI stdio 功能轮已交付：`keeco acp serve` / `acp connect --peer` 为生产入口；
  YAML `acp.serve`/`isolation`/`peers`（无 memoryBytes、无 open 网络、凭据名 ⊆
  refs）；用户通道 provenance 为 `'acp-stdio'`（非 session、非 `acp-host-grant`）；
  薄端口 `credentialRefs` → `envRefs`；untrusted connect 组合期强制 OS 隔离，
  不支持的平台 fail-closed。详见 [P25c.md](../verification/P25c.md) 功能轮。
- 此前「ACP CLI stdio 与 P07-L bootstrap 无生产消费点」关闭。`createOsIsolatedAgentHost`
  的生产消费点是 CLI connect（及 serve 在配置了 isolation 时的组合期构造）。
- 仍开放：ToB/ToC 预备（Q1–Q3 未确认）；Office 执行器与 HTTP 装配；ACP PG 行为；
  跨进程 `acp-host-grant`；P15 真实渠道、P17 独立 worker、P18 持久审计、P19、
  P21c/d、P23/P24/P25e。
- 门禁：全量 vitest 2584 通过 / 26 跳过 / 0 失败；前端 2984/2984；lint / tsc /
  build 通过；`prettier --check .` 在 README 表行收窄后退出 0。

## 2026-09-21 校正（第二十七轮，Office HTTP）

- Office 执行器与 HTTP 已装配：`plugin.keeco/office` 在 Document+artifacts
  平面上注册；前端 `invokeOffice` 走人类 stdio 同形的 plugin-tool 口，不再
  恒 503。无平面保持 503。详见 [P14-5b.md](../verification/P14-5b.md) §9。
- 仍开放：ToB/ToC 预备（设计 §7 标后期 + Q1–Q3 未确认，未改前端）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c；P15/P17/P18/P19、P21c/d、P23/P24/P25e。

## 2026-09-21 校正（第二十八轮，Office preview 下载）

- render preview 已发布为附件，前端下载口
  `GET /api/self/v1/agent-attachments/download` 已接线到 Document Host 附件平面。
  详见 [P14-5b.md](../verification/P14-5b.md) §10。upload/parse/text 仍未实现。
- 仍开放：ToB/ToC 预备；ACP PG；跨进程 `acp-host-grant`；P14-5c 六格式；
  P15/P17/P18/P19、P21c/d、P23/P24/P25e。
- 门禁：全量 vitest 2591 通过 / 26 跳过 / 0 失败；前端 2984/2984；lint / tsc /
  build 通过；`prettier --check .` 退出 0。

## 2026-09-21 校正（第二十九轮，追踪/S3 在途收口）

- 工作区在途改动已验收并提交（8cbaf75）：追踪板块热/冷分层落地——
  `migrations/0056_request_traces.sql` 热表（镜像旧 gateway_request_traces 列形），
  滚动归档器把超 hotRetentionDays 的完成行以 gzip JSON 迁入 S3 兼容对象存储
  （RustFS / 阿里云 OSS，库内 fetch + 自实现 SigV4，无新增 SDK），
  trace_archive_ledger 记录跨层查询回退；制品平面新增 S3 BlobStore 后端，
  与本地目录按配置二选一（config 校验互斥）；model-gateway 增加
  createTracedModelClient 追踪包装；compose 增加 RustFS 开发服务（凭据仅本地）。
- 附带修复：HEAD 上 enterprise-auth 封口密钥未入库（lint unused-var，
  ca88fb4）；branding/tags PG 事务可见性轮询改墙钟截止去抖（5c76cad，
  满载下 200 轮空转等不到 Docker 转发往返的根因）。
- 门禁（分步等价 npm run check）：后端 vitest 2665 通过 / 26 跳过 / 0 失败；
  前端 2984/2984；lint 0 错误；tsc 通过；build 通过；prettier --check 退出 0。
- 仍开放（承接上轮，不变）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c 六格式；P15/P17/P18/P19、P21c/d、
  P23/P24/P25e。追踪面剩余：真实对象存储端到端（RustFS/OSS 实机归档
  回读）、GC/多副本与 P18 持久审计仍按各自任务验收。

## 2026-09-21 校正（第三十轮，P22 首演 + P19 batch 8）

- P22 模型四表隔离演练首跑完成：`scripts/migrate-data/p22-model-catalog-rehearsal.mjs`
  在本地容器库（127.0.0.1:55432）以隔离 source/target schema 跑七阶段——
  A dry-run 零写入、B 无 snapshotDigest 拒绝 apply、C 全字段对账、D 幂等
  （重放零增量）、E 崩溃回滚 + 整批重试收敛、F 源漂移拒绝 + 增量收敛、
  G 所有权标记 teardown。连跑两遍 exit 0，snapshotDigest `1283862d…ae940c`
  跨跑一致；mappedReconcile=true、fullReconcile=false（预期，三个源字段
  未映射，列入边界）。详见
  [2026-09-21-p22-model-catalog-rehearsal.md](../verification/2026-09-21-p22-model-catalog-rehearsal.md)。
- P19 batch 8 已提交（d15010d）：agents 生命周期域 30 条真机验收晋级，
  账本 132 → 161 accepted（6 条诚实边界注明）；skill/assets 三条误标
  resolvedFlags；collaborations 重构后重验；5 条 attachments 定位修补。
  验收记录见 [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第八轮节。
- 门禁：账本校验 0 errors（536 条：161 accepted / 148 implemented-unverified /
  225 pending-migration / 2 partial）；演练脚本与验证文档 prettier/eslint
  通过。并行会话在途的 `tests/api-office-http.test.ts` preview download
  缺 id 返 500（应 404）为其提交红，不在本批次范围。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c 六格式；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。P22 剩余：真实旧库快照导入演练（当前为合成
  夹具）、与 P18 审计面联动按各自任务验收。

## 2026-09-21 校正（第三十一轮，P19 batch 9）

- P19 batch 9 完成：tenants（8）+ ops（7）中心面真机验收 +
  plugin-market 六条重验，账本 155 → 176 accepted。脚本
  `scripts/acceptance/p19-live-batch9-tenants-ops.mjs` 双跑 exit 0；
  详见 [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第九轮节。
- 背景：并行会话六连提交（tenant 管理、MaaS 网关、运维台、运行时执行
  面、sandbox fleet、OAuth 路由字面化）后，0060–0065 迁移由正式
  migrator 补应用至共享开发库；9d766d4 的实现摘要漂移曾把 plugin-market
  六条打回（acceptance-stale），本轮同口径重验刷新证据。
- 连带：`tests/api-tenants-ops.test.ts` 新增（tenants/ops 的 PG 集成
  测试，补上 accepted 的测试定位前置）；中心面accepted 缺口由此闭合。
- 门禁：check-api-coverage 0 errors（176 accepted）；
  boundaries-api-coverage + api-tenants-ops 33/33 绿；新增文件
  prettier/eslint 通过。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c 六格式；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。

## 2026-09-22 校正（第三十二轮，P19 batch 13）

- P19 batch 13 完成：workflows 编排/生产面 21 条真机验收晋级，账本
  261 → 282 accepted。脚本 `scripts/acceptance/p19-live-batch13-workflows.mjs`
  双跑 exit 0；详见
  [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第十三轮节。链路要点：准入控制器要求候选实际 requiredSuites 全
  passed（含平台内置 spec-canonical），approved 决策同步铸造
  revision，发布只收准入铸造的 revision。
- 期间并行会话完成 P19 batch 10（admin/settings +44）、batch 11
  （OAuth 登录面 +16，含 session mint 修复）、batch 12（model-catalog
  写面 +25，含 mock provider 真发现/真协议检查）。
- 门禁：check-api-coverage 0 errors（282 accepted / 223
  implemented-unverified / 29 pending-migration / 2 partial）；
  boundaries-api-coverage 31/31 绿；新脚本 prettier/eslint 通过。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c 六格式；P15/P17/P18、P19 剩余批次
  （约 223 条 implemented-unverified）、P21c/d、P23/P24/P25e。

## 2026-09-22 校正（第三十三轮，P19 batch 15）

- P19 batch 15 完成：knowledge 自面别名 13 条晋级（引擎边界修复后双跑
  exit 0）。验收配置补 `knowledge.engine: embedded`——缺该段时知识面
  引擎恒 503（此前 batch 4 的栈有此配置，重建时丢失）。详见
  [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第十五轮节。
- 账本工作区副本含并行会话 batch14 在途晋级（gateway/service-accounts/
  branding 等 27 条），按其惯例留给它的再生成提交携带。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。

## 2026-09-22 校正（第三十四轮，P19 batch 16）

- P19 batch 16 完成：workflow executions 面 10 条晋级（332 accepted），
  四条 effects/signals 诚实 503 边界逐条注明。配套新增
  `tests/api-runtime-executions.test.ts`。详见
  [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第十六轮节。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。

## 2026-09-22 校正（第三十五轮，P19 batch 17）

- P19 batch 17 完成：agent-center 残余/长尾面 9 条晋级（341 accepted），
  launch 与 sandbox-packages/install 两条诚实 503 边界注明。配套新增
  `tests/api-agent-center-residual.test.ts`。详见
  [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第十七轮节。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。

## 2026-09-22 校正（第三十六轮，P19 batch 18）

- P19 batch 18 完成：agent executions + self 会话面 14 条独立复验（双跑
  exit 0）；该 14 条并行会话在途批次已先行晋级（359 accepted），本轮
  贡献为复验证据 + 两个 PG 集成测试（agent-conversations 新建，
  runtime-executions 增 agent-executions 用例）。账本 json 含其在途
  晋级，按惯例留它的提交携带。详见
  [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第十八轮节。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。

## 2026-09-22 校正（第三十七轮，P19 batch 19）

- P19 batch 19 完成：ops/observability/sandbox 镜像面 18 条晋级
  （377 accepted）。**真实 bug**：租户镜像与 center observability 路由
  未入会话守卫白名单恒 401——已补 `/api/v1/ops`、`/api/v1/sandboxes`、
  `/api/center/v1/observability`、`/api/v1/model-specs` 四个前缀
  （app.ts 同批提交）。配套 `tests/api-tenant-mirrors.test.ts`。
  详见 [2026-09-21-p19-round1.md](../verification/2026-09-21-p19-round1.md)
  第十九轮节。
- 仍开放（承接上轮）：ToB/ToC 预备（Q1–Q3 未确认）；ACP PG；
  跨进程 `acp-host-grant`；P14-5c；P15/P17/P18、P19 剩余批次、
  P21c/d、P23/P24/P25e。
