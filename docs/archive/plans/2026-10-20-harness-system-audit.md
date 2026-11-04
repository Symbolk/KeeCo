# Harness 全链路排查与修复计划

**Goal:** 按同一套 Harness 权威核验共享会话、执行、工具、授权、持久化和恢复，修复发现的问题并记录可复查证据。

**Architecture:** 会话、任务、输入、事件及资源归属复用现有权威；SQLite 和 PostgreSQL 仅为存储适配，本机宿主和在线服务仅为运行适配。保留当前工作区未提交实现，不创建另一套会话系统，不按平台拆分产品语义。

**Tech Stack:** TypeScript、共享 React 会话组件、Harness、Execution Plane、Session ports、SQLite、PostgreSQL、Fastify、Vitest、隔离浏览器验收。

## 执行纪律

- 使用当前工作区源码；不覆盖其他未提交改动，不切换日常服务目录。
- 数据库测试仅使用临时 SQLite 或独立 TEST 临时 schema，独立附件、cookie 和模拟供应商；结束清理。
- 日常数据仅为诊断进行必要只读查询，不写入验收实体，不迁移或重命名真实历史数据。
- 测试替身只证明工程链路；真实供应商、实际安装版及已部署服务须分别记录，未验证不得标为通过。
- 发现不明确的产品行为、数据修复归属或外部服务要求时向用户确认；不以兜底文本、静默降级或假完成掩盖缺口。

## 排查与验收矩阵

| 链路 | 核心位置 | 必验行为 | 状态 |
| --- | --- | --- | --- |
| 标题及历史 | session-title-generation、SessionTitles、SessionLayout、SessionPage | 发送异步生成、并发写入、人工保护、失败重试、持久化、前后台同步、刷新/切换/重启 | 已修复；SQLite/PG、连接协议及浏览器通过；真实供应商另验 |
| 输入与消息 | sessions service、submission、session-advance、SessionTimeline | 单次接收、重试幂等、顺序、流式尾句、编辑/撤回、发送和取消 | 已运行共享 UI、输入契约和浏览器链路；证据见回执 |
| 执行循环与任务 | harness/runtime/agent-loop、run-orchestrator、session scheduler | 状态推进、预算、超时、停止、恢复、失败事实与完成事实 | 已修复历史决定证据及晚注册结算回调；恢复组 231 项通过 |
| 子智能体与外部委托 | session-delegation、native-input-continuation、协议适配 | 身份/授权继承、结果关联、等待/取消/失败、对端报告与强制执行边界 | 原生恢复及双宿主 HTTP 委托通过；外部自有模型按用户确认允许执行并明示 DLP 未覆盖 |
| 模型调用 | model gateway、binding authority、local/connected adapters | 统一账号、绑定、权限/撤销、参数、凭据、额度、费用和审计 | 已补受控模型出站 DLP；选择、Worker、原生协议及语音专项通过 |
| 工具与插件 | native-agent-tools、plugin composition、session tools | 目录与真实执行一致、版本固定/跟随、审批、输入校验、证据、权限撤销 | 已补个人标准插件管理及被原生目录遮蔽的投影；PG/Chromium/独立 Worker 通过；本地通用插件装配边界见回执 |
| 附件/产物/记忆 | session artifacts、document host、resource authority、memory ports | 原权威 ID、持久化/回读、引用与权限、附件恢复、不越权取回 | 已修纯文本 Worker 被附件存储误拦截；资源及恢复测试通过 |
| 会议 | meeting plugin、SessionMeetingRecorder、共享 composer | 同会话录音、转写尾句、保存、AI 整理、失败和刷新恢复 | 5 文件 17 项通过；不代表真实供应商或已部署环境通过 |
| 持久化及恢复 | session stores、run ledgers、session persistence | SQLite/PG 一致、不重放副作用、重启认领、崩溃窗口与清理 | 已修首个 step 前中断的输入 claim；含 73 个真实终止/重启场景通过 |
| UI 投影与观测 | reducers、SSE、history、run tree、audit | 不丢事件、不覆盖草稿、过期响应隔离、失败可见、不以遥测冒充完成 | 共享会话 UI 642 项通过；浏览器确认标题、Logo 切换及草稿保持 |

## 步骤

1. 整理上述链路的入口、实际装配、数据所有者及测试入口；先审查隔离方式再运行测试。初筛测试清单现有 298 个文件，不能仅凭文件名计作覆盖。
2. 修复已确认的标题接线与并发问题：`apps/api/src/app-core.ts`、`apps/api/src/local-entry.ts`、`packages/execution-plane/src/personal-local-session-execution.ts`、`packages/execution-plane/src/session-title-generation.ts`；补 SQLite/PG、连接模型和共享 UI 回归。
3. 分组核查执行/输入、授权/模型/工具、资源/会议、持久化/恢复及 UI 投影。每个发现先记录触发条件和复现，再修复最小权威层。
4. 运行适当的隔离单元、契约、真实 HTTP 与浏览器验收；跨重启验证持久事实；失败与跳过单列，不计作通过。
5. 复核日常 8080 的工作区源码、API 与服务进程；输出证据、已修问题、待确认事项和未完成验收范围。

## 已确认事实

- 初次只读诊断时，日常 SQLite 四个会话均为默认标题、`title_source` 为空，没有 `session.renamed` 事件；未发现已保存的人工标题被此次 UI 改动删除的证据。
- 本机 SessionService 未装配发送时标题钩子，SessionAdvance 未接标题恢复，手动重命名入口未使用共享事件标题写入器。
- 共享生成器曾把模型调用前的整个会话 revision 当作标题写入条件，执行期间无关 revision 变化可导致生成结果无法落库；须保留标题条件和人工保护，由同一写入器按当前 revision 重试。
- 会话页的标题事件能刷新侧栏；离开该页后需要从权威列表补齐后台生成结果。

## 当前回执

修复、各组实际结果、历史失败与未验收边界见 [Harness 全链路排查回执](../reviews/2026-10-20-harness-system-audit.md)。原始日志和机器可读清单保存在 `.local/harness-system-audit/`。两项产品问题已有用户确认并落实；本轮已确认缺陷的实现与隔离验证完成，不将尚未装配的宿主能力、真实供应商或发布安装验收标为通过。
