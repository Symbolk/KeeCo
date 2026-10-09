# Office 版本证据与个人经验

日期：2026-10-08。范围：个人经验的确定性来源证明、账号 API 和采用时复核。不是文档质量评测，也不把调用成功升级为方法正确。

## 实现

新增独立 `OfficeRevisionExperienceEvidence`。使用 `(runId, callId)` 精确定位，先通过现有个人账号来源权限与终态 Run 检查，再读取原始调用，并与个人所属文档的指定已提交版本、摘要、提交时间核对。只接受 session.office 的成功 transact / compose 回执；提案、候选、未知结果、其他工具、不同文档或摘要不匹配均不能成为此类证据。

旧版账本保存直接 output，原生账本保存 ToolExecutionResult；适配器按 Run 执行类型读取正确的值，并保留对完整原始回执的摘要绑定。原生未完成记录仍由调用读取器优先拒绝，不借旧版成功记录回退。整个任务失败但此前已提交文档版本时，可以证明那个版本的提交，不能据此改称任务成功。

证据引用采用现有 call 类型，版本为 `office-revision-v1`。摘要绑定 Run 证据、完整调用和文档提交元数据；完整回执按对象键排序后计算，避免 JSONB 键顺序造成漂移。模型和客户端不提供 owner、outcome 或证据摘要。读取结束前复查调用、版本、Run 身份、账号归属和 Office 权限；精确版本消失、权限撤销或来源改变即拒绝。当前仅支持个人拥有且不受选区授权限制的 Office 文档；共享、企业和委派范围没有因这个接口扩大。

`PersonalExperienceEvidence` 增加 call 引用路由，旧 run-outcome / run-learning 兼容。账号 API 与 API / worker 共用的个人经验 Context 工厂均接入 PG 适配器，所以已有 candidate → review → active、查询、召回、采用、遗忘链路会复核这类来源。没有该来源适配器的替换实现拒绝对应引用。

新增账号接口：

- `GET /api/v1/account/experiences/sources/:id/calls/:callId`：授权后的提交证据预览，只返回提交元数据，不返回调用参数或文档正文。
- `POST /api/v1/account/experiences/from-office-call`：接收 runId、callId 和经验草稿，服务端生成引用并幂等创建候选；不自动审核或授权复用。

已有经验页面把此类证据显示为“Office 文档版本已提交（不代表任务成功）”，避免原先通用 outcome 标签将其误写成“任务成功”。

## 验证

分批后端 8 文件 59 项通过：office-experience-evidence（最终 16 项）、experience-evidence、consolidation-source、personal-memory-experiences.pg、personal-experience-context、office-history-context、office-history-facts、production-execution-wiring。前端 PersonalExperiencePanel 11 项通过。

- 覆盖原生 / 旧版封装、失败 Run 中的真实提交、不同 owner、受限资源、未知回执、错误 Run、提案、文档 / 摘要不一致。
- 覆盖读取中回执、文档版本、范围和账号权限变化，取消、非法定位符、缺失版本和后端故障。后端故障不能变成有效证据。
- 已审核经验在原资源权限撤回后，从召回中排除，精确采用也失败。
- 真实账号 + 隔离 PG + 实际 API 验证：两个账号隔离，两种账本的来源预览，幂等创建、审核、源版本删除后隐藏草稿，以及失去源权限后仍可遗忘。测试没有模型调用。
- 后端构建、前后端 TypeScript、相关 ESLint、架构边界和格式检查通过；保留现有 Fastify、jsdom 与 plugin-loader 基线提示。

## 剩余范围

目前创建入口是 API，尚未提供可视化 Office 调用选择器；现有页面能够正确显示和管理这些经验。自动巩固仍只消费原先请求 / 采纳 / 调用状态材料，本批未将 Office 正文、参数或提交证据自动送入巩固模型。后续需要显式选择来源及覆盖水位，不能把这次能力描述成所有工具的事实提取系统。

尚不证明 Office 渲染质量、任务全部需求完成、外部副作用、失败原因或程序经验的通用正确性。没有新增迁移，没有操作共享数据库迁移或远端服务；在线验收和真实模型费用验证仍未完成。
