# KeeCo Collaboration Work 0.1

状态：实验性内部协议，2026-09-25，第三阶段 C1。协议标识 `keeco.collaboration-work`，精确版本 `0.1`。这不是 A2A、ACP 或 MCP 的版本，也不代表行业标准。

本规范只覆盖 B1 已实现的人类参与者任务流程。规范性 wire schema 位于 `packages/contracts/src/collaboration-protocol.ts`，任务与命令 schema 位于 `packages/contracts/src/collaboration-work.ts`。两者均 browser-safe，不导入 Node、Cordis 或外部协议 SDK。

## 发现和协商

认证后 `GET /api/v1/collaboration-protocol` 返回版本、能力、认证方式和重试约定。能力声明是服务功能，不是当前用户的权限或任务角色；每次操作仍检查当前成员与授权。

`POST /api/v1/collaboration-protocol` 接收一个命令信封，HTTP 成功均为 200。每次请求携带 `offer.versions` 和可选 `offer.requiredCapabilities`，无需保持连接或预先创建协商会话。服务只选择明确支持的精确版本 `0.1`，不将 `0.1.1`、`0.2` 或未知主版本视为兼容。未知候选版本可以与 `0.1` 同时提供；没有交集返回 `protocol_version_unsupported`。任何必需能力未支持则返回 `protocol_capability_unsupported`，不静默降级。拒绝协商不调用任务服务，也不创建回执。

请求必须符合所提供的 0.1 schema；未知方法、字段、类型、越界分页参数和伪造 actor 字段返回 `protocol_invalid`。未知未来版本的全新结构可能先被判为无效信封；客户端应先通过发现端点选择其实现的版本。

```json
{
  "protocol": "keeco.collaboration-work",
  "requestId": "http-attempt-17",
  "offer": {
    "versions": ["0.1"],
    "requiredCapabilities": ["command-receipts", "independent-review"]
  },
  "collaborationId": "existing-collaboration-id",
  "method": "work.command",
  "params": {
    "workId": "existing-work-id",
    "command": {
      "requestKey": "accept-work-42",
      "expectedVersion": 1,
      "action": "accept"
    }
  }
}
```

成功响应包含 `protocol`、原 `requestId`、选中的 `version`、`ok: true` 和 `result`；`result.method` 标明返回类型。变更结果包含 `duplicate` 和完整 `work` 快照。失败包含 `ok: false`、`error.code`；版本未协商时 `version: null`，认证失败或信封无效时 `requestId: null`，避免反射未验证字段。

## 方法与身份

| 方法                   | params                                        | 结果                                    |
| ---------------------- | --------------------------------------------- | --------------------------------------- |
| `participation.accept` | 空对象                                        | 当前认证人的 participantId、active 状态 |
| `work.create`          | B1 create schema（含 requestKey）             | duplicate、work                         |
| `work.command`         | workId、B1 command schema                     | duplicate、work                         |
| `work.list`            | afterId（缺省 null）、limit（1–100，缺省 50） | items、nextCursor                       |

HTTP 身份来自现有认证会话及所选工作身份，workspace 由服务端配置决定。请求不能指定 actor、tenant 或 workspace。进程内参考适配器的 actor 参数仅供已认证的受信宿主调用，不是可接收外部 JSON 身份的入口。无数据库身份配置的本地基础模式也拒绝匿名调用。

任务的 assigneeId、reviewerId、createdBy、completedBy、submittedBy、reviewedBy 均为协作 participant ID，不能用 user ID 替代。邀请接受只改变当前人的成员状态，不创建身份或替其登录。成员角色、scope 和 membershipVersion 由原服务维护；退出后重入不会复活旧分派或批准。

## 状态、成果和权限

主要路径 `offered → active → submitted → approved → completed`。审核退回进入 `changes_requested`，再次提交生成新 submissionVersion。交接回到 offered，新承接人必须接受；已批准任务更换审核人会回到 submitted。取消和完成是终态，迟到命令不能重新打开任务。

仅有效协调者可分派、替换审核人、取消及最终确认。承接人提交，指定审核人审核指定提交版本，最终确认人须与二者不同。协调者可收回已提交或批准的任务，原提交与审核随交接失效。依赖任务必须属于同一协作，承接、提交和完成前均检查依赖已完成。

0.1 的成果是提交摘要及可选 `{runId, version}` 证据引用。引用必须指向同 tenant/workspace/collaboration 下已成功的外层 Run 的精确版本。Run 成功不自动完成工作项；协议不修改 Run 账本。Document 制品合并、文件传输、Agent 自动执行与取消传播未纳入此版本。

## 重试、并发与恢复

`requestId` 只关联一次 wire 请求，可在重试时变化。变更的 `requestKey` 才是领域去重键，其命名空间为 collaboration + 已认证 user，覆盖 create 和所有 command。相同 key、相同规范化命令返回原成功快照并标记 duplicate；改变命令内容、动作或 workId 返回 work_conflict。失败未占用成功回执键。不要给同一操作重试生成新 requestKey。

响应丢失或 503 的操作结果可能未知。客户端保留原命令、expectedVersion 和 requestKey 原样重试，由原账本返回回执；不能猜测失败后重做外部副作用。重放之前仍检查当前成员权限。之后需要当前状态时调用 work.list；成功回执返回历史快照，不能当成最新状态。

不同命令以 expectedVersion 做比较并更新。同一版本的并发变更只能一个成功，另一个 work_conflict。冲突需要重新读取并由调用者决策，不能自动提升 expectedVersion 强行覆盖。

PostgreSQL 部署把任务、回执和既有 collaboration 事件放在同一事务中，进程/服务重建后可以重放。内存实现只有进程内语义，不保证进程退出后的持久性；发现能力因此只称 command-receipts，不承诺所有部署均持久。恢复测试重建 service、store 和 HTTP host 并复用 PostgreSQL，不声称进行了操作系统断电测试。

列表按 id 升序、afterId 独占游标分页。满页返回最后一项 id，否则 null；最后一满页之后可能还需请求一个空页。它不是一致性快照，翻页期间并发写入应由后续同步补齐；不提供事件流游标或增量同步保证。0.1 没有事件订阅方法，已有 collaboration 事件日志继续由原接口维护，尚未成为本协议的版本化事件契约。

Cordis 关闭时原 work service 先拒绝新任务并等待已接受事务完成。协议适配器没有第二套运行队列、状态库、生命周期或恢复权威。

## 错误与 HTTP 边界

| code                                                           | HTTP | 调用者行为                            |
| -------------------------------------------------------------- | ---- | ------------------------------------- |
| authentication_required                                        | 401  | 恢复真实会话                          |
| protocol_invalid / work_invalid                                | 400  | 修正请求                              |
| protocol_version_unsupported / protocol_capability_unsupported | 409  | 明确选择双方支持的能力，禁止隐式降级  |
| work_forbidden                                                 | 403  | 检查成员、角色、分派版本，不自动提权  |
| work_not_found                                                 | 404  | 检查任务与依赖引用                    |
| work_conflict                                                  | 409  | 原样重放或读取当前状态后人工/策略决策 |
| work_dependency_pending                                        | 409  | 等待依赖完成后重试                    |
| work_evidence_invalid                                          | 409  | 检查 Run 归属、版本与成功状态         |
| work_unavailable                                               | 503  | 结果可能未知；按原键和原命令重试      |

这些是协议处理器的响应。进入处理器之前，现有网关可能拒绝过期会话、无效工作身份、非法 JSON、超大请求体或不支持的 Content-Type；这类响应保持现有平台/HTTP 错误结构，客户端须先检查 HTTP 状态和内容类型，不把任何 JSON 自动视为协议成功。未知服务异常只返回 work_unavailable，内部原因交给宿主日志。

## 演进与互操作验收

0.1 使用严格 schema，不保证未知字段兼容。新增字段、方法或改变状态/权限/重试语义必须发布新的精确协议版本及相应一致性用例，不覆盖旧版本行为。双版本并存、废弃窗口和数据迁移须在新增版本时明确定义；当前只实现 0.1。持久回执中的 B1 work 快照尚无独立数据格式版本，未来 schema 迁移必须处理历史回执，不能仅更新 wire version。

已有 A2A 实现映射 Agent Run 执行状态（见 `packages/protocol-a2a/src/mapping.ts`），没有将 Work 的批准/最终确认映射成外部协议事件。ACP 的会话交互、MCP 的工具调用也未实现此 profile 的 adapter。本次不宣称三种协议已完成任务协作互操作，不将 Run completed 等同于 Work completed。

共享一致性套件入口 `tests/helpers/collaboration-protocol-conformance.ts`，只要求宿主提供 send、restart 和场景准备接口。`tests/collaboration-protocol.test.ts` 将它运行在进程内和 HTTP 两种入口、内存和 PostgreSQL 两种存储上，覆盖协商拒绝、权限、完整验收链路、重试恢复、并发交接、撤权重放和分页。HTTP 另有真实 TCP JSON 测试，生产认证与跨入口回执由 `tests/api-collaboration-work.test.ts` 验证。

这仍是一套 KeeCo 参考实现的多个入口，不能算“两家独立实现完成互操作”。第三阶段完成还需要独立外部实现通过同一套测试，并补齐机器身份、能力授权、版本化事件恢复与成果契约。
