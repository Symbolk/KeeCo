# 结构化个人记忆核心与轻量工作状态读取

本轮继续按[整体设计](../plans/2026-10-07-long-running-agent-context-memory-system-design.md)分层研发。以下是实际后端实现范围，**尚不是完整用户使用闭环或整个 Memory System 的交付**。

## 工作状态读取

`RunStore.getWorkingIdentity()` 只返回身份、Session 封存标识和执行栅栏；`getWorkingSnapshot()` 另外返回初始请求、补充采纳事实和调用元数据。PostgreSQL 使用明确 JSON 路径选择，完全不取回 Driver transcript、pending tool 参数、Session 历史或 tool/model 大结果正文。两次授权复查只调用轻量身份端口。

事实快照中的身份在采用前与新读取的身份完整比较；Session 封存 digest/政策标识变化也会拒绝该次采用。保留原来的 Session 权限复核、取消和无缓存行为。内存与 PG 采用相同中立 DTO，Context 不再依赖整个 `RunRecord` 的大字段。

PG 回归使用含大段合成历史、待执行参数和最终输出的真实数据库行，确认完整 Run 保留这些正文，工作状态快照不含正文，且状态与传统读取投影一致。这是传输字段覆盖证明，不是线上 P50/P95 或实际 token 节省测量。

## 记忆核心

| 层/模块 | 已实现 |
| --- | --- |
| 中立记录 | `MemoryRecord`：稳定 ID、独立账号 owner、个人 namespace、偏好类型、revision、状态、正文、用户声明来源、有效期和时间 |
| 写入与版本 | `MemoryRecordService` 构造来源和时间；create/correct/forget 使用同一 CAS 与幂等契约；每次纠正有新版本 |
| 存储权威 | `MemoryRecordStore` 的内存与 PostgreSQL 实现；PG 同一事务维护 head、版本和命令结果，不使用外部索引决定有效版本 |
| 可替换检索 | `MemoryRetriever` 只返回 ID/revision/匹配原因；服务从所有者范围内回读当前正文，拒绝外部/旧 revision，采用前再次回读 |
| 生命周期 | 失效时间影响召回，历史仍可解释；forget 清空所有版本正文、来源和有效期，并保留撤销元数据；命令重放只返回 ID/revision，不缓存正文 |
| 导出 | `keeco-memory-records-v1` 导出版本链；PG 单条 MVCC 查询取得一致版本视图；撤销记录不再导出旧正文 |
| 账号治理 | 退出企业不改变独立账号下记录；显式注销账号才删除 heads，versions/commands 级联删除；临时停用账号仅阻止访问 |

新增迁移 `0204_memory_records.sql`。表按 `owner_account_id` 归属，没有把个人记忆放在企业成员的 tenant/user 标识上。新记录暂时只支持明确偏好；不是通用企业事实或程序经验的授权入口。

## 不变量与测试

- 同一命令重试保持原记录身份；同一幂等键不同正文明确冲突。过期之后再重试已完成写入仍返回原动作结果，不能把已到期偏好恢复为有效。
- 两次并发更正用相同 expected revision，仅一个成功，另一个得到版本冲突；旧正文只保留在可解释版本历史，不进入默认召回。
- 即使可替换索引返回其他账号、旧 revision、重复或缺失 ID，正文仍从当前账号权威存储读取。旧候选不能压掉后续同 ID 的有效候选。
- 读取期间忘记某条记录或撤销账号授权，最后采用边界拒绝旧正文；检索 Provider 故障直接报告，不伪装成没有记忆。
- 导出、旧命令重放及旧索引不能恢复遗忘后的正文。遗忘范围只涵盖本模块及其派生索引的后续采用；不能撤回之前已输出或外发的内容，亦不删除 Session/执行原始证据。
- 账号注销测试实际调用产品注销接口并检查三张表为空；企业退出测试调用现行成员退出接口，确认个人记忆 revision 与正文保持不变。

验证包含内存/PG 同一契约、真实隔离数据库迁移、当前账号 API、普通与原生 Context 端口和 API/独立 worker 装配。`npm run build:server`、工具/测试 TypeScript 与改动文件 ESLint 通过。架构检查只报告既有 YAML/env 基线项。

最终联合回归为 8 个文件、60 项通过：`memory-records`、`task-working-state`、`task-working-state.pg`、`account-closure.pg`、`account-participation.pg`、`production-execution-wiring`、`reference-context-port`、`native-context-identity`。

本地应用迁移尚待远端测试服务维护授权：`config/local.yaml` 连接远端 `keeco` schema，当前已应用至 0203。0204 在隔离 schema 验证通过，但 CLI 的独占迁移准入被远端 `keeco-test-api-1`（172.18.0.6）持有的共享运行锁拒绝，返回 `runtime_owner_present`。没有跳过准入锁或终止远端服务。最新本地 API 因 schema manifest 不匹配暂不能启动，8080 返回 502；需短暂停止该测试服务、应用 0204 后恢复。此项已向用户请求明确授权，不能把构建通过当成本地运行已更新。

企业退出回归中，既有 Collaboration WebSocket 连接已因该模块退役而失效。测试改为断言旧端点 404，并继续核验当前 HTTP 和 worker 身份在成员退出后的拒绝行为；没有恢复退役接口。

## 下一阶段必须完成

2026-10-08 进展：以下第 1 项与第 2 项中的个人管理页面已完成，详见[账号 API 与页面验证](./2026-10-08-personal-memory-surface.md)。运行时自动召回及其余项目仍待完成；本记录保留核心阶段的原始边界。

1. 把真实账号认证适配器接入 `MemoryOwnerAuthority`，装配 API 与插件生命周期；服务端决定 owner，不能接收客户端或模型自报所有者。
2. 完成个人页面的查看、记住、纠正、忘记、版本解释和导出；接入运行时相关召回。当前核心已导出但**未接入 UI 或自动召回**，现有 CoreMemory 仍按原路径运行。
3. 在调用最终采用处完成来源/目的地约束与跨个人/企业身份处理；不能只验证旧索引里的权限字段。
4. 增加任务经验候选、EvidenceRef/派生依赖、冲突复核、源撤销传播，再实现异步巩固、索引重建和其他 Provider 适配。
5. 当前文字检索为小规模目录扫描基线；尚无全文/语义索引性能承诺、跨 Provider 排名校准或真实模型成本评测。

整体目标继续有效，以上核心契约不能被当作所有后续验收已完成。
