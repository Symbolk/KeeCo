> 2026-09-29 最新部署状态：**服务在本地运行，远程 tlaic-dev 提供 PostgreSQL/Redis 数据库资源**。tongminglaic/keeco 已备份并从 0145 迁移至 0162；本地 API 已启动，首方 text.normalize 插件已安装并经冷启动装载。统一定向验证为 7 个文件、32 条通过。真实管理员 HTTP 调用、全提供方业务验收和完整进程竞争仍延期，不能据此宣布整个基座完成。详细边界、证据和操作见 [单进程试运行交付](KEECO-RUNTIME-TRIAL.md)。以下早期“未部署/仅静态交付”记录属于当时状态，现以本条与试运行记录为准。

# CR01—CR07 修复交付记录

当前阶段：本轮开发完成后已统一验证，最终定向执行 17 个套件、80 条用例全部通过。此结论只覆盖下述修复范围，不继承旧 P16 PASS，也不表示完整业务适配已经完成。

## 实现和验收范围

| 编号 | 实现                                                                                                                                                                                               | 直接验收用例                                                                                                                                                             |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CR01 | 处理确认必须关联已持久化、正常结束且确实 claim 输入的 Session turn；仅 received/queued 不算 processed；持久 pending inbox 恢复主动唤醒；结算阻挡未处理输入                                         | runtime-input-processing-evidence；runtime-input-crash-processes.pg：两个真实 PID，队列 splice 已持久/未持久分别 SIGKILL，旧工作不重发                                   |
| CR02 | operation owner/fence/control_version、effective revision、instance association、operation outcome 同一 PG 事务；成功后才切本机准入和退役旧代。编译后的 desired 保存也核验版本，恢复不写新 desired | runtime-control-commit-processes.pg：真实 PG gate/coordinator + 独立 PID/IPC，候选资源为 fixture；profile-installation-chain.pg：安装服务候选切换与迟到 desired 保存竞争 |
| CR03 | 配置行为改变一律新 generation/publication，旧 lease 保留旧实例及配置                                                                                                                               | runtime-publication-config-leases：真实 Host acquire，旧新租约行为各自固定                                                                                               |
| CR04 | 冷恢复只按 committed effective 封存资产装载；无 running 槽位仍可恢复；failed desired 保留而不提升有效                                                                                              | profile-installation-chain.pg：新 bootstrap/owner 恢复 A，不再尝试失败 B                                                                                                 |
| CR05 | 新 0161 纠正历史 processed：保留 legacy_processed_at，移除无 proof 的 processed；读取 delivered 不升级；证据不足必须对账                                                                           | runtime-input-upgrade-evidence.pg：真实从 0160 升级，覆盖 missing/received/completed/unknown 四类；旧迁移 SQL 保持原样                                                   |
| CR06 | 复用 GraphExecutionPort/GraphDriver 的工具、等待/事件、问答、审批、外部效果对账协议；0162 保存从属交互事实，无第二 Run 引擎                                                                        | workflow-interactions.pg；runtime-workflow-interaction-routes；workflow-tool-pin-selection；workflow-runtime-execution.pg                                                |
| CR07 | 文件数不能等价于场景覆盖；双对象用例改名；新增真正跨进程强制退出/交错用例；最终以具体断言和范围报告                                                                                                | 上述跨进程用例及最终验证日志                                                                                                                                             |

## 不可含糊的运行契约

1. 输入处理是正常结束 turn 的持久消费证据，不等于业务成功或所有外部效果已对账；interrupted/forked/blocked 不算完成。存在中断 claim 或旧无证据处理标记时，拒绝自动重投，报 input_reconciliation_required；人工先查 Session、Run Call 与回执，不可仅清空标记重放。
2. 新控制事务为生效权威；本地切换失败不撤销已经成功的持久发布，不把操作改写 failed；恢复收敛该 committed head，遗留候选/退役失败进入清理记录。
3. 配置此次取消原位更新路径。即使 volatile/reload 字段也创建新代次，保持旧发布租约承诺；restart-required 的配置仍保存 pending，需显式执行相应生效操作。
4. 等待和人工任务受 tenant、Run 状态、expectedVersion、稳定请求身份约束；重复相同信号/决策幂等，冲突拒绝。审批必须有明确 approverUserIds，all 需要所有声明审批者通过，任何拒绝走失败。
5. unknown 效果不盲目重发。持久 applied/not-applied 对账事实从属于原 Call，applied 必须提交真实 result 字节及匹配 digest，generation/version/request/provider 检查通过；GraphDriver 通过原 checkpoint CAS 继续。not-applied 走节点失败，不自动重复副作用。
6. 本轮新提供 17 种 port 节点适配及原 reducer 的控制/数据节点。AgentStep、MemoryRead/Write、Schedule、AgentCall、SubWorkflow、Compensate、ArtifactExecution、MessageReply 等专用业务端口，以及没有 sealed plugin binding 的直接企业连接仍未适配，准入拒绝。不得将本轮描述为所有工作流节点/完整 P14/F06/B08 已完成。
7. Debug 运行没有生产封存插件解析，不获得工具执行权限；实际生产工具调用必须匹配 binding 对应 resolutionDigest，再检查定义和 operation；不能仅凭同名/同定义找工具。
8. 核心源码保持项目自有 Cordis 和适配层，不新增 deepseek-ai 应用模块依赖，不复制整个 DSH。

## 数据与部署

新增 0161、0162；不更改已应用 0153/0154。需统一验证后按既有迁移流程部署，运行代码要求这些新增列/表。旧记录保留稳定身份和审计时间。上线时停止旧 API/Worker writer，迁移后启动新构建。migrations/rollback 中 0161 拒绝自动语义回退并保留审计/proof，应前滚修复或恢复核验备份，不能将 legacy 时间重新当作处理证据。0162 回退前停止准入、导出事实并排空活跃任务，脚本有拒绝条件；回退脚本本轮未执行。

## 统一验证

本轮 PG 验证使用独立数据库/随机 schema，不操作共享业务 schema；共享测试配置未改写。验证完成后已删除独立测试库和临时私有连接配置，清理记录见 database-cleanup.json。完整 JSON/log 在 .local/verification-cr-20260929/。

| 检查                | 实际结果                                                                                                                                                          | 证据                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 最终修复及回归整批  | **17 套件 / 80 passed / 0 failed / 0 skipped**，真实一次完整定向执行                                                                                              | repair-final-single-run.json                                            |
| 定向修复 13 套件    | 最后一次执行合计 **63 passed / 0 failed / 0 skipped**；是带来源的重跑审计，不伪造一次全量绿色记录                                                                 | targeted-clean.json + profile-final-02.json；latest-evidence-audit.json |
| 失败修正后回归      | 6 套件 **28 passed / 0 failed**，含失租 whenIdle、输入处理时间点、配置候选、正式发布 Question、具体 binding 提供方、交互 API                                      | regressions-final.json                                                  |
| API 账本/迁移 guard | 2 套件 **82 passed / 0 failed**；账本只同步真实 locator，未增加 accepted；迁移根目录 guard 在真实 checkout 重跑                                                   | guards-final.json；api-coverage-write-final.log                         |
| 全量后端首轮        | **4202 passed / 19 failed / 75 skipped（4296 tests）**，不是绿色；包含修复过程中的旧源码/旧断言                                                                   | backend-all.json                                                        |
| 最后执行结果审计    | **4215 passed / 7 failed / 75 skipped（419 套件）**；晚写 desired 用例使总数增至 4297。失败只在 assistant-sessions.pg.test.ts：draft 登录 401；该分支未改写       | latest-evidence-audit.json，逐文件列出来源                              |
| 构建/类型           | 后端 build、全项目 typecheck、前端 build 通过                                                                                                                     | build-03.log；typecheck-regressions.log；build-client.log               |
| lint/架构           | 本轮文件 lint 和架构 guard 通过；全仓 lint 有 assistant-sessions.pg.test.ts:338 的 unused app 错误                                                                | scoped-lint.log / scoped-lint-regressions.log；boundaries.log；lint.log |
| 前端测试            | 首轮 **3109 passed / 17 failed**；3 超时套件串行重跑 **39 passed / 0 failed**。余 14 条失败位于 assistant/sessionReducer、DesktopHome、DesktopWorkspace；未改组件 | client-tests.log；client-timeout-retry.json                             |
| 格式                | 全仓首轮 143 文件有格式问题；不批量改其他研发文件掩盖；本轮文件单独检查                                                                                           | format-check.log；scoped-format.log + scoped-format-api-final.log       |

### 修复结论与剩余研发范围

- CR01—CR05 的本轮缺陷已实现并在上述范围验证：消费证据、唤醒、待处理输入阻止结算、原子发布、不可变配置代次、effective 冷恢复、历史纠正迁移。失租 holder 的 whenIdle 只收敛，不落旧 fence 的处理确认。
- CR06 必需工具/等待/信号/问答/审批/unknown 路径已补；有真实 PG GraphDriver、正式发布 Question + 封存绑定、真实本地 HTTP 模型回归。工具解析单测 mock authority/SQL；unknown 工具图使用真实 Run/Call/target 派发，但提供方是 fixture。**不宣称所有插件提供方或业务节点均已生产端到端验收，P14/F06/B08 整体仍部分完成。**
- CR07 已撤回按文件 PASS 推断所有 V/A/S 通过；独立进程用例分别验证输入 SIGKILL 恢复和 PG 管理 fence 竞争，不等价于完整双 API/Worker 所有窗口。V16 发布归档独立恢复、V71 全生产双进程领取、V/A/S 逐断言审计继续保留缺口。
- 下一阶段继续在 GraphExecutionPort 上适配第 6 条专用节点/连接，补真实封存插件提供方端到端图与 V/A/S 逐场景证据；独立修助手会话登录和 UI 契约失败。不得引入 DSH 应用模块或第二执行账本。
- 本轮未部署、未在业务库应用 0161/0162。不能宣布整个基座或项目已经完成。
