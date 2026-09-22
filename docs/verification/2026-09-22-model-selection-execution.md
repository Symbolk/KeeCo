# 显式模型选择与计划执行验证

> 后续增量已接通参数配置档及显式参数的实际执行和恢复，见[参数验证](2026-09-22-model-parameter-execution.md)。本页保留当时检查快照；默认偏好、thinking/speed 和完整模式执行仍未因此完成。

本批让显式模型选择进入原生 Run、协作和计划的实际执行，不代表完整偏好编译、编排模式或全系统迁移完成。

## 行为

- 原生 Run 与协作 HTTP 接受 `modelPreference` 模型标识，WS 的 run.start/message.send/input.append/plan.draft 传递同一选择。它只表示用户意图；身份、模型目录可见性和当前授权仍由执行绑定权威验证。客户端不能提交 server-owned model pin。
- 显式选择参与原生和外层幂等摘要。同键切换模型、或把明确选择改为默认选择会冲突；历史未携带模型选择的摘要保持不变。服务端精确引用采用固定字段顺序，PostgreSQL JSONB 重排不会改变摘要。
- 草稿解析所选模型，在计划摘要覆盖的内容中保存 identifier、modelCatalogId 和 semanticDigest，不保存凭据或服务端地址。确认复验精确目录行、语义及当前授权；路由变化或授权撤销在创建外层运行前拒绝。历史带模型偏好却无精确引用的草稿需要重新起草，不能默默采用当前同名模型。
- 已安装 Agent 的显式选择不得扩大其发布配置中的模型范围。多分支在外层接纳前逐个核对，不能把一个 Agent 发布的模型改为用户任意指定的模型。
- 新增迁移 0101，为外层运行增加可空 model_selection。显式选择在外层运行与计划回执的原事务中保存，内层提交、等待输入续跑和重建服务后恢复均继承该引用。原生实际派发仍使用现有模型网关、配额、计量、追踪与派发前授权检查，不引入第二套路由。
- 原协作 HTTP 读模型与 WS 运行投影返回持久的 modelPreference，供冻结前端重新打开协作时恢复选择；不从当前默认值重新推断。
- 等待输入时尝试更换模型会在写消息前拒绝，WS 也不会把这次拒绝转成另一个默认运行。模型字段和部分草稿资源字段的畸形值不能被强制转换成空选择。
- 运行模式目录增加实际执行器条件。仅具备 harness.model.v1 不再使 planned/review/tot 显示为可用。目前没有接入这些模式的执行器，显式模式选择被拒绝，不能代入普通运行。新增 `/api/v1/runtime-modes` 与原路径共用 handler，并加入会话认证；模式实现仍是未完成业务。

## 检查

- 执行绑定权威：选择不同于默认的模型，并检查实际模型调用携带的 invocation；同键换模型冲突；预解析无运行写入；授权撤销和语义变化零派发；不能扩大发布配置；续跑不能换模型；历史摘要和 JSONB 顺序保持稳定。
- 计划在内存与 PostgreSQL 双存储下验证：草稿重放保留原引用，变更与撤权拒绝，成功确认保存引用，等待输入继续使用原模型；缺少权威及历史未固定的选择不产生运行。
- `tests/model-selection-execution.pg.test.ts` 使用独立 PostgreSQL schema、真实注册 Cookie、私有供应商/模型目录及本地 HTTP 协议夹具。默认模型 A，HTTP 原生、协作及认证 WS 计划明确选择 B，检查上游请求均为 B。跨个人租户选择私有模型零运行、零请求；计划后路由变化、禁用模型不创建确认运行；在外层事务提交后注入响应丢失，再关闭并重建独立 worker 组合，恢复相同引用并执行 B，实际计量和追踪各一次。
- 同一生产集成验证目录新旧路径一致、匿名请求拒绝。第一轮加入新路径检查时发现缺少认证前缀（合法会话也得到 401），补齐后通过，没有放宽认证。
- WS 回归覆盖畸形模型/Agent/附件/知识选择，以及不可用模式的明确拒绝；断言没有写入运行或消息。升级测试从旧 schema 写真实历史行，应用后逐列比较，新增 model_selection 为 null，原计划、确认回执和上下文保留。

模型供应商为可控 HTTP 夹具，不声称真实商业供应商或浏览器完整旅程验收。只读检查了原前端 entryPlans/types 协议：偏好为字符串，计划读取允许额外服务端字段；没有修改前端源码。

首轮五文件 134 项通过；补充双存储/畸形输入/目录条件后六文件 153 项通过。扩展七文件检查为 153 项通过、1 项失败（新路径认证前缀遗漏）；修正后两个相关文件 27 项通过。最后追加四项模式拒绝用例进入全库门禁。日志分别为 `/tmp/keeco-model-focused1.log`、`/tmp/keeco-model-focused2.log`、`/tmp/keeco-model-final-focused.log`、`/tmp/keeco-model-route-recheck.log`。最终全库结果另记。

## 剩余范围与升级

部署需先应用 0101，再启动读写 model_selection 的新版本。历史记录不回填新模型引用。旧进程不会消费新选择，不应在同一新任务接纳链路中混跑。

本批只接通明确选择，没有实现 collaboration_defaults 的完整继承、模型参数配置档、thinking/speed 编译或自动补全计划。编排模式、计划插件/附件/知识、完整发布 instructions/guardrails、原页面结果导航、旧数据映射与 S4 切换仍是目标内的缺口。台账不能因这些回归通过自动升为 accepted。未提交、未发布、未切换生产。

第一轮完整 `npm run check` 退出 0：后端 278 文件 / 3135 项通过（另 2 文件 / 26 项跳过），前端 390 文件 / 2984 项通过，类型、lint、完整构建与格式通过，日志 `/tmp/keeco-model-check.log`。随后只读前端核对发现需要补充运行读模型的 modelPreference 投影，补齐后真实 HTTP 读回、WS 和原协作接口三文件 40 项通过（`/tmp/keeco-model-projection-tests.log`）。最终代码的第二轮完整检查另记，不能用第一次的快照替代。

## 最终代码与分项复验

- 第二次完整 `npm run check` 的 lint、全部类型检查通过；后端 **277 文件 / 3134 项通过，1 项失败，另 2 文件 / 26 项跳过**。唯一失败为共享工作区 `apps/api/src/agent-debug.ts` 增加错误映射后，台账的三个路由定位过期。该完整命令退出 1，日志 `/tmp/keeco-model-check-final.log`，不能改记为一次全绿。
- 初次四文件复验仍包含上述三条定位漂移（70 项通过、1 项失败）；按最新工作区重新生成台账、保留状态和历史验收证据后，台账文件 **32 项通过**，日志 `/tmp/keeco-model-ledger-regression.log`。这是静态定位修复，没有刷新历史业务验收摘要或提升 accepted。
- 最终共享工作区重新构建、类型检查后，执行权威、模型选择生产装配、原 Skill/API/worker 装配、计划双存储、WS、历史迁移、模式目录、Agent 调试及台账 **9 文件 / 198 项全部通过**，日志 `/tmp/keeco-model-delivery-regression.log`。包含最后的原协作模型偏好读回断言。
- 原前端 **390 文件 / 2984 项通过**，日志 `/tmp/keeco-model-client-final.log`；服务端与客户端完整构建通过，日志 `/tmp/keeco-model-build-final.log`。保留既有 jsdom/CSS、eval 和构建体积告警。
- 分项格式检查发现共享 Agent graph-definition 等 8 个文件需要整理；只运行机械格式化，保留业务实现。最终全库格式和全部类型检查退出 0，日志 `/tmp/keeco-model-format-verified.log`、`/tmp/keeco-model-typecheck-verified.log`；随后上述 198 项回归使用这份构建通过。全量测试数量属于执行时的共享工作区快照，不全部归为本批成果。
- 原前端三个契约文件只读校验、API 台账只读校验和 `git diff --check` 通过。台账仍为 **536 项：440 partial、95 implemented-unverified、1 explicitly-unsupported、0 accepted**；144 个 Node-only 路由、2 个未解析调用点、125 项待审。没有把新增接口或拒绝未实现模式折算成业务迁移完成。

最终检查采用完整命令的真实结果加修复后的分项复验，不声称最后一次完整命令退出 0。完整迁移目标继续保留。

最终 `npm run lint` 退出 0，含架构边界检查；保留原前端 4 项既有 any 警告，日志 `/tmp/keeco-model-lint-delivery.log`。最终 `git diff --check` 通过。
