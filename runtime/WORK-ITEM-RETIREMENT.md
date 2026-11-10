# WorkItem 正式退役决定

日期：2026-10-06。范围决定，不是运行验证记录。

用户允许将工作项迁入 Session 或正式放弃。本轮选择正式退役独立 WorkItem 产品功能，取代 2026-09-29 Session 设计和实施计划中「将工作项迁入 Session」的承诺。Session 仍提供现有成员、委派、计划、交互和资源能力；这些能力的存在不代表完整工作项状态机已经迁移。

## 当前事实与边界

- `migrations/0164_unified_sessions.sql` 创建了 `session_work_items` 占位表，但当前 `packages/session` 没有对应业务状态机、服务端口或 `PgSessionStore` 写者，API/worker 也没有 Session 工作项入口。建表不能作为已实现证据。
- `collaboration_work`、`collaboration_work_receipts` 保存旧工作项事实。旧生命周期包括指派、依赖、提交、审阅、验收与关闭；本轮没有将它们映射成 Session 工作项。
- 当前产品不提供独立工作项的负责人/期限、依赖跟踪、提交审阅或业务验收关闭流程，也不承诺 Run 成功等于工作项完成。
- Session delegation 负责有权限边界的执行委派与结果汇合，计划步骤负责执行规划。两者均不是旧 WorkItem 全生命周期的替代实现。
- `@keeco/collaboration` 中保留的工作项代码、`contracts/collaboration-work.ts` 和历史测试仅用于旧格式及历史行为回归；不得作为当前产品入口或 Session 能力证明。保留代码不授权生产组合重新挂载旧业务写者。
- `scripts/check-boundaries.mjs` 的 `retired-work-items` 守卫禁止生产代码重新写入工作项历史/占位表、恢复独立工作项服务或路由声明，以及通过包名或相对路径导入退役的 Collaboration runtime。历史包、审计读取和注销清理仍可保留；对应允许与拒绝用例位于 `tests/boundaries.test.ts`，执行结果以统一验证记录为准。

## 数据保留

保留 `session_work_items`、`collaboration_work`、`collaboration_work_receipts` 及既有迁移和历史记录。本次不增加迁移、不删表、不删除数据、不回写历史迁移，也不自动把旧工作项转换为 delegation、计划步骤或已完成 Session 项目。历史访问仍受既有身份和权限边界约束；本决定不新增读取或写入 API。

若以后重新引入独立工作项，必须重新获得产品范围授权，定义 Session 下唯一业务所有者、迁移/权限/审阅/完成条件，并提供真实 API 与验证证据，不能只恢复旧路由或把占位表登记成已实现。

## 文档与验收取代

保留以下 2026-09-29 设计摘录作历史依据（已被本决定取代，不再执行）：

- US08 原标题为「Session 成员、委托、工作项与信息边界」，原任务要求「将有效成员、指派、工作项、审阅能力迁入 Session」。
- 原持久模型把 `session_work_items` 定义为「可选协调信息及 Run/Artifact 关系；业务完成条件独立于单个 Run 完成」。
- 原 UX 要求「工作项只在有负责人、期限或独立跟踪需求时物化」。
- 原 B10 要求「工作项关闭与 Run 完成不一致」时不伪造业务完成，并明确跟踪条件及交付限制。

原 US08「工作项迁入 Session」及 US-B10「工作项关闭与 Run 完成不一致」作为历史设计保留；当前产品范围撤销这项承诺。B10 编号保留并标记 **退役 / 不计产品通过**，不删除失败记录，也不将历史 `collab.pg B10` 的通过结果转成 Session 验收通过。原矩阵编号总数只是历史索引，统计当前有效范围时必须分列退役项。

当前契约、UX、冻结自审、验收矩阵、验证记录及 2026-09-29 实施计划已加日期取代说明。冻结自审此前把 `session_work_items` 列为 `PgSessionStore`/`MemorySessionCore` 已拥有的事实族属于错误声称，已撤回。

本决定只闭合工作项的产品范围选择；其余 Session 功能的实现和验证仍以对应源码、用例和 `KEECO-RUNTIME-STATUS.md` 为准。本次文档收尾未运行测试、构建或迁移。
