# Harness 跨宿主补查回执（进行中）

2026-10-21，当前工作区。用户要求覆盖 Web、SQLite 桌面宿主与独立 Worker。本回执记录本轮修复及实际证据，不代表整个 Harness 已无缺口，不代表在线服务器已部署或安装包已验收。先前回执见 [上一轮](2026-10-20-harness-system-audit.md)。

## 已修复并验证

| 链路 | 实现与边界 |
| --- | --- |
| 输入与执行所有权 | 同 Session 的 durable input 接纳、事件收养、投递串行化；重复并发输入只唤醒一次。Worker 跟进保留附件；原生工具回执仍由执行账本掌握。 |
| 共享会话能力 | SQLite 装配提问、委托、参与者、分支、资源、目标及会话笔记；GenUI 表面、动作 claim、结果和恢复持久化。新表面 ID 由宿主分配 UUID v7，与外部 callId 分离。 |
| 记忆与技能 | 装配中立记忆端口、实时身份及范围校验、删除/历史/CAS；个人记忆不进入共享、委托或自动化上下文。技能真实发布快照与指令读取进入同一模型上下文。 |
| 发布、安装与自动化 | SQLite 使用同一智能体构建、服务端验收、发布、个人激活、安装配置及运行绑定服务。普通会话选择、草稿调试及调试历史接入；补齐图执行、图插件上下文和调试并发配额。自动化仍要求已发布并安装的智能体；完全退出不保留进程，重启按既有有界补跑策略处理。真实 loop/graph 任务均验证重启补跑、幂等及撤销后零模型请求。 |
| 图等待 | 模型/纯节点和 Wait 已接入共享图驱动；抽出共享等待期限与输出契约，SQLite 持久化原始期限，重启不延长，取消不继续。新 PG 等待实体同样使用 UUID v7，原有行不改写。Question、HumanApproval、EventReceive 尚未在 SQLite 放行，见下文。 |
| 会话内创建与优化 | 抽出存储及身份端口，SQLite 与 PG 复用 Creator/Optimization 服务、冻结快照、授权、模型调用和用户确认。SQLite 持久化取消、恢复、测试账本、AKO 套件及升级 claim、验证集占用；未知模型副作用保留预留额度，不自动补发。实际协议链路完成私有技能保存、模型测试、用户确认发布、优化评测和重启读取；基线已通过时保留原版本。运行时代码缓存归受信宿主的持久化 UUID 所有，不伪装为人或进入人的附件同步；不改写既有附件归属。 |
| Office、资源与交付 | 历史及当前工具证据复用同一文档权限与来源逻辑；SQLite 审批策略读最新版本和同 Session 的真实回执。生成文档实际写入、重启读取、缺失/异主文档拒绝均验证。补齐资源引用、GenUI 文档变更端口及交付清单/审批/导出/恢复；导出真实字节并验证摘要，重复执行不增加回执。未接入的发送通道仍明确拒绝。 |
| 模型出站 | SQLite 主会话、辅助调用和会议复用共享配额、预算与追踪；保留调用方结算包装。补齐图片输入读取、生成文件持久化及向量工具装配。模型资源归属及 DLP 仍经共享网关执行；外部私有模型沿用用户已确认的“允许执行但明示未覆盖”边界。 |
| MCP 多进程 | API 可读取 Worker 所持已授权能力的持久化元数据；元数据不授予本进程执行权。撤销通过持久化 releasing 栅栏、实际连接关闭、持有进程确认才返回释放完成；过期租约不伪装成关闭确认。 |

## 隔离证据

所有写入均为临时 SQLite 根目录、独立附件/cookie，或独立 TEST PostgreSQL 中的随机 schema；模型和 MCP 为本机确定性协议对端。实际存储、HTTP、Harness、SDK、stdio 进程和浏览器执行；不以协议替身评价真实供应商质量。结束清理数据、连接及进程。

| 验收组 | 结果与证据 |
| --- | --- |
| SQLite 运行矩阵 | 17 文件、25 项通过，`cross-host-isolated-matrix-final.log`。包含记忆、技能、提问/GenUI、普通会话选择智能体、草稿调试、发布安装、自动化、媒体、Office、交付、创建/优化、等待与重启。 |
| API / Worker / MCP / Office 证据 | 6 文件、39 项通过，`cross-host-worker-verified.log`。含真实第二 API 查询 Worker 能力和答复 SDK 请求、独立 Worker 同步、重复输入接纳及 Office 权限证据。 |
| 图执行与交互 | PG 12 项工作流执行、11 项交互通过；共享等待抽取后的交互再验证通过。SQLite 等待成功、超时和取消 3 项通过。`cross-host-graph-regression-3.log`、`cross-host-graph-timers-debug.log`、`cross-host-timers-final.log`。 |
| 创建、优化与代码恢复 | 创建回归 5 文件77项通过，优化/SQLite 状态及本机协议 4文件31项通过。最终宿主代码归属、创建到发布与优化、取消/未知调用恢复及 PG 计费重试 3文件5项通过。`cross-host-creator-regression.log`、`cross-host-optimization-regression.log`、`cross-host-authoring-verified.log`。 |
| 共享服务复验 | 9文件中47项首次通过；唯一失败为计费夹具未建立统一账号成员关系，按现有计费权威补齐测试身份后已单独通过；未削弱产品计费校验。`cross-host-shared-services-final.log`、`cross-host-delivery-live.log`、`cross-host-authoring-verified.log`。 |
| 浏览器 | 12条通过，pageErrors=[]，cleaned=true，模型请求4次。真实双 SQLite 宿主、HTTP、Chromium：标题、Logo 双向切换、当前会话/草稿、第二轮上下文、委托、同步/确认、离线意图及重启。`cross-host-browser-verified.log`、`.local/local-execution-acceptance/report.json`。本机 Web 无 preload；不是在线站点或新安装包的验收。 |
| 共享 UI / 编译 | 共享会话 UI 71文件652项通过；服务端构建、测试工具及客户端 TypeScript 通过，所改源文件 ESLint 通过。`cross-host-shared-ui.log`、`cross-host-build-verified.log`、`cross-host-tools-verified-final.log`、`cross-host-client-verified.log`、`cross-host-format-lint-verified.log`。 |

日志均在 `.local/harness-system-audit/`。各组有交叉，不能相加当成独立用例总数。恢复/进程被杀的102项既有回归本轮已通过，见 `cross-host-workers-final.log`；该日志含后来已修复并定向复验的旧夹具失败，不将整份日志标为全通过。

夹具修正还包括：PG schema 分批清理避免锁资源耗尽；副作用恢复测试显式授权执行；永久上游失败使用400，500按现有可恢复错误重试规则处理。未将安全检查或重试策略改弱来获得通过。

## 未完成与等待用户确认

1. 图 Question / HumanApproval 的统一会话展示和回答/恢复入口，尤其指定审批人的最小可见范围、多人全部同意规则。已发出策略问题，未获回答；不会因此把审批人自动加入私有会话。SQLite EventReceive 和绑定工作流的完整执行/触发装配仍需继续补齐，不把显式 unsupported 算作完成。
2. 基础动作权限：全量工具目录使发现工具、计划、完成等基础动作也进入账号开关。未授权发现工具会阻断之后已授权的业务工具。已询问这些基础动作固定可用还是继续逐项开启；尚未替用户改变默认授权。协议测试显式开启所需发现和业务能力，不能据此宣称默认使用路径已修复。
3. 已发布智能体的原生插件依赖与候选插件目录仍有 SQLite 装配缺口；标准插件/MCP 的会话选择已验收，不等于旧候选绑定/原生插件生命周期也已补齐。此项仍需实施及独立验收。
4. 上述之外仍要继续完成整个 Harness 能力/入口矩阵的逐项检查，不能根据当前通过组作“无任何遗留问题”的结论。

## 日常环境

最新核验：4310 API 的 cwd 为当前仓库，进程运行工作区 `apps/api/dist/local-entry.js`，仍由桌面宿主管理；`scripts/dev.ts` 仍负责当前工作区编译与热更新。8080 HTML 含 `/@vite/client`，实际 `/health/ready` 返回 ready=true、database=sqlite。未切换发布快照、其他检出或云端业务库。没有发布、提交或推送。
