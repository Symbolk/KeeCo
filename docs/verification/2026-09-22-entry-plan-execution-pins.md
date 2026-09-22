# 计划执行选择与发布版本验证

> 后续增量：显式模型偏好已接入授权、计划精确引用、外层持久化、API/worker 执行和原运行读模型，见[模型选择验证](2026-09-22-model-selection-execution.md)。下文保留本批次当时的边界；默认偏好继承、参数配置档、thinking/speed 和编排模式仍未完成。

本批修复已确认计划与实际 Agent 执行之间的选择、版本及重试一致性。完整计划产品、原页面旅程和 S0—S4 迁移仍未完成。

## 行为

- 原生协作接受 1–8 个唯一 Agent，单 Agent 同样使用发布指令、工具和绑定执行。原 WebSocket 的 `agentId`、`agentIds` 按旧 planner 的合并去重语义接入；人工输入续接保留单 Agent 的指令和发布绑定，并把新回答送入后续模型请求。
- 计划确认比较草稿参与者的精确修订 ID 和摘要。草稿存在未解析参与者时拒绝确认，不能遗漏所选 Agent 后继续运行。读取计划重新计算内容摘要，防止仅凭数据库保存的摘要接受被改写内容。
- 外层分支解析得到的安装版本、发布、修订和摘要作为服务端预期值交给原生执行权威。接纳前再比较，发布变化不能悄悄替换用户确认的配置。预期值只是约束，不能授予权限；派发时仍执行现有的实时授权检查。
- 协作按租户、工作区、协作及请求键精确查找已接受运行。相同请求恢复原运行，不重新解析新的发布；语义变化返回冲突。确认已写入运行但确认回执失败时，重建服务后可以绑定原运行。同一计划的确认回放校验原提交主体。
- 原生接口的幂等重复结果也核对 Agent 选择。明确选择新发布却复用旧请求键时返回冲突；同一 Agent 未指定新版本的重试仍返回原运行。原历史请求摘要不重写。
- WebSocket 计划草稿保留插件组合及覆盖选择，非法插件/偏好形状拒绝。当前尚未接入执行的插件、附件、知识引用及非默认模型/思考/速度选项，在确认时明确拒绝，不忽略后返回成功。该拒绝不是这些能力的实现。

## 验证范围

- `tests/collaboration-entry-plans.test.ts`：内存与隔离 PostgreSQL 验证单 Agent 的实际工具执行、人工输入续接、确认回执故障与重建、发布变化、主体隔离、未实现选项、未解析参与者及计划篡改。
- `tests/execution-binding-authority.test.ts`：安装版本、发布、修订及摘要的接纳与继承检查；原生幂等键复用新发布必须冲突。该新反例在旧代码真实得到 duplicate，日志 `/tmp/keeco-plan-pins-idempotency-red.log`，修复后通过。
- `tests/production-execution-wiring.test.ts`：真实注册 Cookie、PostgreSQL 私有模型/发布/Skill、生产 HTTP 单 Agent 执行及 API/worker 装配；在外层解析之后更新安装版本，验证原生拒绝且零新增模型调用。供应商使用本地 HTTP 协议夹具，不能代表真实供应商或完整自助发布验收。
- `tests/collaboration-ws-p06.test.ts`：真实 socket 验证单 Agent、列表、合并去重、输入提升、插件选择保存及确认拒绝；拒绝后同时检查外层和原生账本为空。

前一轮五文件 171 项通过，日志 `/tmp/keeco-plan-pins-tests2.log`；补充原生幂等及 WS 选择后五文件 177 项通过，日志 `/tmp/keeco-plan-pins-tests4.log`。后续未解析参与者拒绝、零运行断言的最终结果以全库检查记录为准。这些是重叠的测试快照，不相加。

## 仍需完成

完整计划的插件能力、附件/知识引用、runtimeMode、偏好编译及直接 run.start 的 planRef 等契约仍需逐项实现；不能由本批的选择一致性推导为已支持全部入口字段。运行会话、自动化结果导航、可信自助发布、语义记忆、旧数据迁移和逐接口业务效果验收继续保留缺口。trusted-local 夹具没有生产授权绑定；生产绑定证据以上述装配测试为准。

追加只读旧行为对照发现两个必须继续修复的具体差异：旧 `collaboration_runtime.go:879` 的公开 Start 拒绝所有客户端 PlanRef，只有内部 reviewed-plan adapter 可以消费；旧 `entry_plan_confirmation.go` 在接纳事务内复核计划头。当前 Node 仍忽略直接 run.start 的 planRef，并允许历史修订独立确认；`tests/collaboration-entry-plans.test.ts` 的既有断言还固化了后者。须以同一事务核对计划头、创建外层运行并绑定确认回执，和草稿写入使用相同锁，之后才启动原生执行。单独增加接纳前读取或确认后检查不能关闭竞态。已经确认的历史修订仍应返回其原回执，不能重新执行或改指向新版本。

后续批次已经实现上述原子接纳和公开 planRef 拒绝，当前证据及部署边界见[计划确认事务验证](2026-09-22-entry-plan-atomic-admission.md)。上段保留为发现问题时的记录，不再作为这两个差异的当前状态。

未改前端，未提交、发布或生产切换。台账不自动升级 accepted。

## 全库检查

本批 `npm run check` 已执行，日志 `/tmp/keeco-plan-pins-check.log`：lint、服务端/工具/前端类型通过；后端 273 个文件通过、1 个失败、2 个跳过，3079 项通过、2 项失败、26 项跳过，命令在后端阶段退出 1。两个失败均是共享工作区同期新增的服务端准入测试：最后一次依赖复验期间证据过期，应拒绝决定。当前源码已经加入提交前的有效期复验，本批未替换该任务实现。按当前代码单独复验 `tests/agent-server-admission.test.ts`，15 项全部通过，日志 `/tmp/keeco-plan-pins-admission-recheck.log`。不能把该分项复验改写为单次全量命令退出 0。

前端单独补跑 390 个文件、2984 项全部通过；客户端构建通过。日志 `/tmp/keeco-plan-pins-client.log`、`/tmp/keeco-plan-pins-client-build.log`。原前端三个契约基线检查通过，日志 `/tmp/keeco-plan-pins-frontend.log`。台账只读检查通过，仍为 536 项（440 partial、95 implemented-unverified、1 explicitly-unsupported、0 accepted），同期 143 个 Node-only 入口、2 个未解析调用点、125 项待审核；这些数量不是业务完成率，日志 `/tmp/keeco-plan-pins-ledger.log`。

最后重新执行全库类型检查（含服务端构建）、lint、全库格式、台账只读检查和 `git diff --check`，均通过。日志分别为 `/tmp/keeco-plan-pins-final-types.log`、`/tmp/keeco-plan-pins-final-lint.log`、`/tmp/keeco-plan-pins-final-format.log`、`/tmp/keeco-plan-pins-final-ledger.log`。保留既有前端四项 any 警告及客户端构建警告，没有修改冻结前端来消除警告。
