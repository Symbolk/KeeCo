# 统一记忆系统实现差距审查（修改前基线）

> 本文记录本轮实施前的审查，下面的“当前”均指修改前状态，部分源码已撤除。实施后的结果与仍未覆盖的设计项见 [四范围记忆实施结果](2026-10-08-four-scope-memory-implementation.md)。真实 TeamSpace 当时已存在；缺的是记忆接入，不能根据旧 CoreMemory 的 `teams=[]` 判定产品没有团队。

日期：2026-10-08。基线：[统一记忆系统设计](../plans/2026-10-08-unified-memory-system-design.md)，包含 §1.1 的全局、团队、个人、智能体范围，以及 §15 的 A–D / S1–S12。

审查对象为当前工作区，包含未提交和未跟踪的源码。审查采用源码、生产组合入口、当前执行的测试及本地 HTTP 检查；没有修改业务实现、切换运行配置或迁移业务数据库。测试使用既有测试配置和测试隔离范围。历史审查报告只作定位线索，不将历史通过记录算作本轮执行结果。

## 结论

**尚未实现设计要求的统一记忆系统。已有较完整的局部能力，核心收敛仍未完成。**

当前完成的是包边界整理、个人中心重复入口撤除，以及各条路径自己的版本、权限、检索、遗忘和巩固能力。CoreMemory、偏好、经验、个人材料仍各有当前值权威和使用流程。现有记忆应用没有管理新增 account 记录的统一闭环。

按设计批次评估：A 有可复用基础但未通过完整验收；B 未完成唯一写入口；C 有局部采用校验但未统一；D 有局部清理和回归测试，但缺少统一迁移、恢复、真实任务及浏览器闭环验收。不能把某一批视为已完整交付，也不宜用源码数量计算完成百分比。

## 逐项对照

| 设计要求 | 当前实际状态 | 判定与差距 |
| --- | --- | --- |
| 一个 Memory 领域，不接 tl-memory | `@keeco/memory` 已承接 records、experience、catalog；原独立 workbench 包退出，workbench 为子路径；有外部服务退出测试 | 包结构方向已落地；不等于对象、数据和生命周期统一。无需新建记忆包或接回外部服务 |
| 全局 / 团队 / 个人 / 智能体 | 现有页面仍为 text/private/team/tenant 文档视图；“全局记忆”展示 tenant 文档；CoreMemory PG `teams: []`，team 更新拒绝；Agent 有旧独立文档存储 | 尚未实现新范围模型。tenant 不能算部署公共全局，旧 Agent 文档不能算统一记录的 Agent 视图 |
| 标题、正文、所属范围组成通用记录 | `MemoryRecord` 固定 `namespace: personal`、`kind: preference`，没有通用标题和 owner/resource 外壳；Experience 有独立结构 | 未实现通用记录。材料已有 title 不代表四类对象都统一 |
| 一个当前状态权威、一组命令 | 偏好写 `memory_record_heads/versions/commands`，经验写 `memory_experience_heads/versions/commands`，材料写 `memory_catalog_records`；CoreMemory 仍直接更新身份和资源 memory 字段 | 未统一；不能仅在外面加聚合查询就完成设计 |
| CoreMemory 是统一记录的原子文档视图 | 仍调用 `core_memory_patch` 更新原 JSON 文档 | 未实现 text/private 到 note 的映射、view revision 成员版本向量、旧 CAS 到新记录的原子适配 |
| 连续个人身份和统一授权证明 | account 所有权、账号隔离、个人激活限制已存在；独立账号接口与工作区接口仍用不同身份入口，工作区访问 account 接口返回 403 | 有身份安全基础；403 修复避免误报过期，不代表完成统一访问证明与可信历史映射 |
| 企业混合使用、来源限制跟随记录 | 个人运行授权要求个人 tenant、独占 Session、浏览器用户来源；拒绝委派、共享及企业目的地 | 有保守边界，但企业任务按授权使用个人偏好、退出企业后派生约束等目标尚未完成 |
| 在现有记忆应用统一查看、纠正、遗忘 | 页面读取 `useSelfCoreMemory` 和旧 workbench；独立个人偏好/经验/材料面板只在各自文件与测试中，未由生产页面挂载；旧 profile 链接重定向 | 重复入口已撤除；管理闭环未接上。不能把页面打开成功算作新增记录可管理 |
| 对话工具、页面、后台走同一命令 | 偏好 REST 调 `MemoryRecordService.remember`；运行时可见 `memory.read` 仍读取 CoreMemory；后台生成走经验命令 | 未见统一的对话记住/纠正/遗忘命令贯穿全部调用方 |
| 一个召回协议和采用复核路径 | API 与 worker 分别注册 personal-memory、personal-catalog、personal-experience、core-memory；各自采用校验有效 | 共用 Context 组合器，但仍是四条 Memory 选择与验证路径；缺少跨类型去重、冲突和适用性决策 |
| 版本、幂等、并发纠正 | 偏好存储在同一事务处理 head/version/command，支持 expectedRevision、重复命令及冲突解决；经验有自己的对应机制 | 已有且本轮局部测试通过；需迁入共同内核，保留这些保证 |
| 撤销、遗忘、派生失效 | 偏好遗忘清空历史正文；经验有依赖及 erasure queue；材料有 tombstone、使用设置及同 Session 跨 Run lineage 守卫 | 局部已实现。偏好/经验仍用 revoked 表示遗忘，未统一区分保留正文的撤销与清正文的 forgotten；跨类型、共享产物、跨 Session 和备份恢复水位没有整体证明 |
| heads/versions/command/dependencies/outbox 原子提交 | 偏好事务没有统一依赖/outbox；经验有专用依赖及清理队列，索引更新也在其专用写入里 | 有事务构件，未形成设计的通用事务内核 |
| 异步巩固、预算、失败及取消 | 有 ConsolidationWorker、来源复核、任务/事件消费、受治理模型调用、运行器与 API/worker 生命周期接线 | 源码已有局部实现；目前产出仍为独立经验候选，需要改为通用命令。此次未重新执行完整巩固专项测试 |
| 执行恢复独立于记忆 | 有 WorkingCheckpoint、task continuation、执行账本及回执语义 | 已有架构基础；不能据此宣称“更换模型/执行器且无重复副作用”的 S5 完整场景通过 |
| 统一迁移、路由代次、旧 writer 拒绝及回退 | 既有 `transferTo` 明确只是工作台快照复制，不是在线 writer 切换；现有旧 writer 仍在生产组合中 | 未找到覆盖新设计的迁移 manifest、范围切换状态机、路由代次围栏和切换后逆向迁移闭环 |
| 真实收益与完整生产验收 | 有组件/集成回归及基础健康检查 | 缺固定真实任务的质量、重复说明、旧错复发、总费用、P50/P95 对照；此次未做登录后浏览器完整操作 |

## 可核查源码位置

- [记录契约](../../packages/memory/src/records.ts)：10–24 行固定 preference；184–220 行显示遗忘映射为 revoked。
- [偏好事务](../../packages/memory/src/record-pg.ts)：65–135 行为独立写入、幂等、CAS 和历史清除。
- [经验事务](../../packages/memory/src/experience-pg.ts)：205–269 行为另一套 head/version/command、依赖和清理队列。
- [个人材料存储](../../packages/memory/src/catalog/personal-pg.ts)：独立 records、导入、使用设置及遗忘。
- [CoreMemory PG](../../packages/memory/src/core-memory-pg.ts)：94–112 行团队层为空；117–161 行仍直接更新 identity memory；166 行起是 Agent 存储。
- [记忆页面](../../src/client/app/pages/memory/MemoryWorkbenchPage.tsx)：67–72 行范围标签，113–114 行旧 CoreMemory hooks，443–494 行编辑器与团队/tenant 正文。
- [路由](../../src/client/app/routes.tsx)：121–132 行记忆入口，202–204 行旧 profile 链接跳转。
- [API 组合](../../apps/api/src/app.ts)：3815–3871 行四类贡献者接线，4796 行起各独立 API 注册。
- [worker 组合](../../packages/execution-plane/src/worker.ts)：1157 行起分别注册个人记忆、材料、经验贡献者。
- [个人运行身份](../../packages/execution-plane/src/personal-memory-context.ts)：24–54 行目的地限制；100–148 行偏好单独贡献和采用复核。
- [账号接口身份](../../apps/api/src/personal-memory-auth.ts)：区分有效工作区身份的 403 与未登录 401。
- [材料 lineage](../../packages/execution-plane/src/personal-catalog-lineage.ts)：44–47、89–119 行限定当前 Run 与同 Session 历史。
- [工作台迁移](../../packages/memory/src/workbench/service.ts)：191–226 行说明及实现快照复制，不进行 writer cutover。
- [后台巩固](../../packages/memory/src/consolidation-worker.ts)、[后台运行器](../../packages/execution-plane/src/consolidation-runtime.ts)、[工作检查点](../../packages/agent-runtime/src/working-checkpoint.ts)、[延续状态](../../packages/agent-runtime/src/task-continuation.ts)。

## S1–S12 验收状态

“局部证据”不表示该编号通过。此次没有将任何完整 S 场景登记为完成。

| 编号 | 当前证据与剩余要求 |
| --- | --- |
| S1 个人与跨应用 | 无企业真实账号 API 闭环及个人 Context 有通过测试；缺应用 A/B/C 与现有记忆页采用同一通用记录的闭环 |
| S2 并发纠正 | 偏好 CAS、冲突及组装后复核有通过测试；尚未覆盖统一对象及多 Agent 实际派发全场景 |
| S3 三类身份 | 本轮验证独立账号隔离、旧工作区凭证返回 403 而非 401；未完成新统一入口下含可信激活旧个人的三类全链路 |
| S4 混合来源 | 当前个人运行路径排除企业；不能用拒绝功能算混合使用、退出与派生撤权通过 |
| S5 长任务恢复 | 有账本/检查点/延续构件；本轮未执行切换模型/执行器、巩固失败并发及真实副作用次数核对 |
| S6 遗忘与乱序 | 偏好历史清除、防重放、旧索引过滤及材料历史依赖有局部测试；缺统一跨类型清理暂停、旧 worker 延迟及重启组合演练 |
| S7 委派与共享 | 个人复用仍拒绝委派和共享；已有部分历史来源校验不能替代 grant、回传和跨 Session 复制传播 |
| S8 降级与容量 | 有来源失败传播、采用复核与 Context/Gateway 构件；未完整验收统一召回故障及必需材料超容场景 |
| S9 迁移与回退 | 工作台快照迁移测试通过；不是 §14 要求的新记录切换与回退 |
| S10 组件替换 | 有中立边界及既有组件测试；本轮未执行规定的完整组合替换矩阵 |
| S11 真实收益 | 本轮没有固定真实任务、多次运行的正确性、成本与时延对照；不能给出节省比例 |
| S12 生产接线与浏览器 | API/worker 测试及本地 8080 基础链路通过；未完成登录后的个人记忆闭环及对应派发记录核对 |

## 本轮验证

- `npm run build:server`：通过。
- 后端 13 文件：197 通过，1 条条件跳过。包括实际测试数据库路径；唯一跳过为工作台迁移中只适用于 PG 的测试在 memory 参数分支跳过，不能写成 198 全部通过。
- 前端 3 文件：60 通过。覆盖路由、个人中心、现有记忆页面。
- 测试存在 Fastify 弃用及 jsdom CSS/canvas/伪元素提示，未导致失败；前端测试不等于真实浏览器验收。
- 4310 监听 API PID 9460，cwd 为当前 KeeCo 工作区，父 PID 55730 为 `node --watch apps/api/dist/index.js --config .../config/local.yaml`。
- `http://127.0.0.1:8080/health/ready` 返回 `ready: true`、`database: ready`、`release: development`；首页源码包含 `/@vite/client`。
- 基础健康、cwd、前端标记只能证明检查到的本地链路状态，不能证明统一系统已完成或业务数据已迁移。

测试命令（Node 24.18.0，使用现有 nvm bin 路径）：

```sh
npm run build:server
./node_modules/.bin/vitest run tests/memory-records.test.ts tests/memory-record-conflicts.test.ts tests/memory-experiences.test.ts tests/personal-memory-context.test.ts tests/personal-experience-context.test.ts tests/personal-memory-catalog.test.ts tests/personal-catalog-context.test.ts tests/personal-catalog-lineage.test.ts tests/personal-memory-routes.pg.test.ts tests/core-memory-input.test.ts tests/memory-service-retirement.test.ts tests/memory-workbench-migration.test.ts tests/production-execution-wiring.test.ts
npm run test -w @keeco/client -- app/routes.test.tsx app/pages/ProfilePage.test.tsx app/pages/memory/MemoryWorkbenchPage.test.tsx
```

## 下一步实施顺序

1. **补完 A 的纵向闭环**：在现有 records 中建立通用标题/正文/owner/状态/使用规则；接身份权威，做真实旧数据清点与映射预演；现有记忆应用首先完成无企业个人记录、查看、纠正、遗忘。保留已有 CAS、幂等及完整正文保证。
2. **完成 B 的权威切换**：CoreMemory 转原子文档视图，偏好、经验、工具和后台转统一命令；按已验证范围切换并拒绝旧 writer；原材料保留明确来源去向。不能只把三个旧面板搬进记忆页。
3. **完成 C 的统一使用**：合并四条召回/验证路径，传播来源依赖，覆盖普通/native/恢复及企业/委派；先建设资源、用途、audience 和目的地证明，再开放混合使用。
4. **完成 D 的证据与清理**：逐项执行 S1–S12，补迁移/回退/重启和真实收益数据，再退出重复状态机、无调用组件和旧 writer。旧表删除仍受数据核验和保留规则约束。

当前工作量的主体是记录权威、身份与来源治理的收敛迁移，而不只是界面整理。已有局部能力应保留并迁入统一内核，避免重新建设第五套长期服务。
