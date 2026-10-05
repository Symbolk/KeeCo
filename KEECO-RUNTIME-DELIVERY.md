> **2026-09-29 15:02 当前交付：Cordis 通用工具执行与原生包管理闭环已实现并更新本地服务。** 新增包无需专用 executor；支持导入、安装、Profile 配置、启停、卸载；市场、会话与编辑器共用真实 Cordis 安装身份。插件后端 18 文件/219 条、前端 10 文件/74 条定向验证全部通过。构建和类型检查通过，服务本地、数据库资源仍使用 tlaic-dev。完整测试仍有助手会话、旧协议路径及客户端历史失败，不能称全产品已验收。完整实现、验证边界和部署证据见 [本轮交付](KEECO-CORDIS-COMPLETION.md)，新增插件见 [接入契约](runtime/CORDIS-PLUGIN-AUTHORING.md)。
>
> 下方按批次保留的记录属于历史事实；与上述当前交付冲突的“text-tools 专用 / 配置 503 / 尚未部署 / 未测试”表述，均不得作为当前研发决策依据。既有多进程及全业务验收延期范围不变。

> 2026-09-29 系统插件入口适配：会话与协作/Agent 执行、Agent/Workflow 编辑器、后台已安装、记忆工作台统一到真实 Cordis 目录；文本插件接入精确绑定与受管调用。后端 11 文件 146 条、前端 7 文件 60 条通过；本地 API 已更新。完整范围与未完边界见 [Cordis 插件目录接线](KEECO-CORDIS-PLUGIN-CATALOG.md)。

> 2026-09-29 插件体系口径纠正：本项目插件目录仅展示 Cordis Profile/Loader 条目与真实 Cordis 插件 Fiber，普通 MCP 连接或 Agent Plugins 资料不因登记而成为 Cordis 插件。主程序条目、Harness 核心插件、原生安装插件已接到统一目录；定向 8 文件、28 条通过。具体边界与证据见 [Cordis 插件目录接线](KEECO-CORDIS-PLUGIN-CATALOG.md)。目录可见不等于所有业务适配或独立卸载能力完成。

> 2026-09-29 最新部署状态：**服务在本地运行，远程 tlaic-dev 提供 PostgreSQL/Redis 数据库资源**。tongminglaic/keeco 已备份并从 0145 迁移至 0162；本地 API 已启动，首方 text.normalize 插件已安装并经冷启动装载。统一定向验证为 7 个文件、32 条通过。真实管理员 HTTP 调用、全提供方业务验收和完整进程竞争仍延期，不能据此宣布整个基座完成。详细边界、证据和操作见 [单进程试运行交付](KEECO-RUNTIME-TRIAL.md)。以下早期“未部署/仅静态交付”记录属于当时状态，现以本条与试运行记录为准。

> 2026-09-29 CR01—CR07 修复与统一验证结果见 [修复交付记录](KEECO-RUNTIME-REPAIR-20260929.md)。最终整批修复及回归 17 套件、80 条通过；完整后端按最后执行结果仍有 7 条助手会话失败。CR01—CR05 的本轮缺陷已验证；CR06 必需交互路径已补，但完整 P14/F06/B08 与全 V/A/S 覆盖仍部分完成。旧 P16 文件级 PASS 不作为全规格验收依据。该修复批次结束时新迁移尚未在业务库部署；随后试运行已应用至 0162，见最新部署状态。

# KeeCo Runtime 交付与证据记录

> 2026-09-28。**当前未完成开发，未通过统一验收。**
> 当前主规格：[研发交接](KEECO-RUNTIME-HANDOFF.md)；完成度只查 [状态总账](KEECO-RUNTIME-STATUS.md)。

## 1. 本轮实际交付

- 按用户纠正重写主规格、契约、复用清单、状态、整合协议和统一验证。
- 明确允许采用成熟源码/实现逻辑/Profile 语义，要求去除 DSH 模块依赖，避免无必要的颠覆性重写。
- 保留 C01—C12、B01—B09 的必要能力，延续 F01—F08 的可靠性要求。
- V01—V100 逐项作为当前行为规格重新发布，并新增 A01—A12 自主性与迁移场景；不继承历史通过结论。
- 旧文档全文退出当前执行入口，只留导航；原始正文、静态修复记录和测试锚点可从备份追溯。
- 本轮只改文档，没有修改业务代码、依赖清单、数据库或测试代码，没有运行项目测试/构建/检查。

### 1.1 本轮文档全面审查与计划交付

- 新增[审查报告](KEECO-RUNTIME-DOCUMENT-REVIEW.md)：十项文档/代码边界发现，区分已修正文档与待修源码。
- 新增[P01—P16 研发计划](KEECO-RUNTIME-DEVELOPMENT-PLAN.md)：文件落点、依赖排序、实现动作、静态交付、业务分工与统一验证责任。
- 同步主规格、契约、复用清单、状态和两份整合协议；补元数据 v1、输入确认事务/序号/冲突、独立 Session、候选提交后恢复、既有图执行器复用。
- 保留 V01—V100/A01—A12，并增加 S01—S09 必需故障窗口细分，全部未运行。
- 本轮仍仅修改文档，没有实现新服务、修改业务/测试代码、启动其他开发任务或运行项目检查。
- 文档静态核对：14 份当前文档的本地 Markdown 链接未发现失效目标；V=100、A=12、S=9；保护范围内 2,654 个源码/配置/迁移文件与本轮开始摘要一致。这是文件比对，不是项目测试或运行验证。

### 1.2 执行会话源码静态交付（2026-09-28 至 2026-09-29，P02—P15）

- P04—P14 全部源码工作包静态交付（runtime 内核文件、F01—F07、C01—C12 整批接线、B01—B09、F06 真实工作流执行）：逐包事实与文件见 [状态总账](KEECO-RUNTIME-STATUS.md) §2—§9，符号级采用与偏差见 [复用清单](runtime/ADOPTION-MAP.md) 各 P 吸收记录。
- P15 整合材料交付：[迁移演练与存量交接材料](runtime/KEECO-RUNTIME-MIGRATION-DRILL.md)（新迁移 0138—0160 清单、解码/割切门规则、七类存量盘点 SQL 模板与处置事实条件、维护 runbook、旧执行权威退役盘点、P16 演练场景）；[统一验证 §7](KEECO-RUNTIME-VERIFICATION.md) 逐项 V/A/S → 用例映射与五个拟新增套件处置；新建 tests/runtime-independence.pg.test.ts（两服务分区 + 双进程收敛）。
- 迁移编号事实：0159 为并行 D04 工作流（assistant_sessions，纯增量）；本工作包工作流执行迁移由 0159 改号 **0160**（runner 四位前缀唯一性守卫会拒绝重号，两文件当时均未应用）。
- **全部"已编写/未运行"**：按用户指令，P01—P15 未运行任何测试/构建/typecheck/lint/服务/探针/数据库迁移；统一执行在 P16（K07/F08）。
- **package-lock 如实标待生成**：五包符号链接与锁再生成是 P16 首项，当前不存在锁文件即不伪造；产物身份在 P16 冻结后回填本文件 §5。
- 未提交任何 git commit/push；分支共享未提交工作原样保留。

### 1.3 P16 统一验证执行与修复交付（2026-09-29，K07/F08）

- 在隔离快照树（`.local/verification-snapshots/p16-20260929-020512/tree`）完成统一验证：锁冻结（sha256 `c8b99ab2209cc2dcf97eda52bface7b8c6d1ee15dec90baeb4a179636aa1c9aa`）、安装/构建/typecheck/lint/format、隔离 PG（`keeco_p16verify`，一次性 schema，已 DROP）迁移演练 **32/32**、全量后端套件定局轮 + JSON 逐文件复现轮、§7 V/A/S 严格审计 **41/41 映射文件 PASS（0 ABSENT/0 SKIP/0 FAIL）**。逐阶段数字与证据日志名见 [状态总账](KEECO-RUNTIME-STATUS.md) §11。
- 定局结果：**Test Files 1 failed | 401 passed | 9 skipped（411）；Tests 6 failed | 4186 passed | 75 skipped（4267）**。唯一红为 tests/assistant-sessions.pg.test.ts ×6（D04 并行工作包所有，行为性 401，按约束留红）；客户端 16 失败为分支既有红（前端未改）。
- fix-triage-fix 修复登记 52 项（不为全绿删断言），其中产品缺陷修复：
  - **#50** apps/api/src/app.ts —— API 组合 Office 授权器补 `installationPrefixes: ['collaboration:']`（此前 API 进程自派发的原生协作 Office Run 全被 permission_denied）。
  - **#51** packages/execution-plane/src/office.ts、worker.ts、apps/api/src/app.ts、office-invoker.ts —— 新增 `firstPartyOfficeAuthorizer` 的 `liveGrant` 选项与共享 `officePluginGrantVerifier(pool)`，agent 插件绑定封存的租户 plugin-platform 安装 id 以持久授权行逐派发复验准入（B03/V86；与绑定权威准入规则同构；撤销下一次派发生效）。
  - 真实语法修复两处（sessionDraft.test.ts、process-host.ts）；0154 down 脚本删除 `keeco.runtime` 探测键（演练发现）。
- 数据库面：迁移演练与全部后端套件轮次（test-04 至 test-07，`.local/test-database.yaml` 于 03:35 起指向 `keeco_p16verify`）都在本地一次性库 `keeco_p16verify` 上执行 —— 演练用自有一次性 schema，套件按 P21a 习语建随机一次性 schema、用后即删；**共享 `keeco` 库未被本轮任何执行触碰**；`keeco_p16verify` 于收尾 DROP。
- 镜像回写：快照树内全部 P16 变更（源码/测试/文档/迁移/再生成锁，1026 路径；与冻结基线逐文件校验，真实仓库冻结后零分叉，无覆盖任何并行改动）已回写到真实仓库工作树；`.local/test-database.yaml`（真实仓库指向共享 `keeco` 库）与并行进程正在写入的 `logs/client.log` 有意不回写。快照树与基线 tar 包留作证据。
- 未提交任何 git commit/push；分支共享未提交工作原样保留。

## 2. 前序止损事实

旧整包迁移会话已停止并收到纠偏指令；23 个 DSH 镜像 workspace 与旧接线脚本已移到可恢复备份，五个 Cordis/配套基础目录保留。回退时 287 个受保护文件未变化。

见 [回退与续接记录](runtime/CORRECTION-HANDOFF.md) 与 [目录/确认清单](runtime/rollback-latest.json)。当前业务仍有上游 npm 运行时依赖，待按自有契约和成熟实现逐项接替；不能把“移走镜像包”当作依赖解耦完成。

## 3. 历史运行日志

| 文件                                              | 当时记录的实际汇总                                     | 不能推导的结论                               |
| ------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------- |
| .local/verification-logs/backend-tests-final2.txt | 371 文件通过、10 跳过；3,991 用例通过、75 跳过；EXIT=0 | 不证明改造后的本地核心/多进程/全部业务已通过 |
| .local/verification-logs/client-tests-final.txt   | 397 文件、3,072 用例通过；EXIT=0                       | 不证明新后端完整业务链与发布恢复             |
| 同目录其余构建/检查日志                           | 历史报告记载若干通过项，本轮未重跑                     | 不作为当前工作区冻结版本证据                 |

原始日志保留。历史内存 adapter、旧 ledger、helper 或标题匹配不能代替默认生产装配、真实 PG、独立进程与正确断言。撤销的是扩大后的验收结论，不是否认实际通过。

## 4. 文档历史快照

本轮重写前快照：[runtime-docs-rewrite-20260928-111834](.local/backups/runtime-docs-rewrite-20260928-111834/documents.json)。

其中包含旧主规格、状态、交付报告、迁移方案、CLAUDE、整合/验证文档，及 original-v100.json、database-requirements.md。旧状态中的 F01—F04 实现记录和 M01 复制事实没有丢失。

备份属于本地追溯材料，可能不随仓库发布；当前规范和所有必要要求已经写在新文档中，实施者无需依赖备份才能开发。备份不作为有效研发指令。

## 5. 最终交付报告的必填项

1. 实际交付范围及未完成/未验证项。
2. 源码、锁文件、迁移、配置、fixture、发布产物的完整内容身份。
3. C/B/K/F 条款对应的真实实现与业务调用链。
4. 每个 V/A 场景的用例、断言、执行入口、命令、环境、日志和结果。
5. 失败/跳过及其影响，不能隐藏必要场景。
6. 数据/发布升级与回退、已移除依赖和旧路径、许可证与来源。
7. 只有全部必要能力完成且统一验证成立，才将结论更新为“验收通过”。

实际运行结果和规格覆盖分开记录；未运行不写通过，旧日志不复用为新版本结果。
