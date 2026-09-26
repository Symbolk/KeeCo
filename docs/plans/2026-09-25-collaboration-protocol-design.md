# 第三阶段 C1：版本化协作协议与一致性基线

**当前状态：** 用户随后明确要求优先回到 Cordis 与插件生态。本切片保留为已实现的实验性参考，暂停后续 C2—C4 扩展；当前工作以[原生 Harness 实施账本](2026-09-25-native-harness-adaptation.md#当前主线cordis-与插件生态优先)为准。

日期：2026-09-25。用户明确要求“进入第三阶段”，据此立即启动 C1；A/B 未完成项继续保留，不将之前的完整验收门槛作为启动条件。

本次交付针对已经落地的 B1 任务协作，建立实验性 `keeco.collaboration-work@0.1`。详细 wire 规范、失败与恢复语义见[协议文档](../protocols/collaboration-work-0.1.md)。原前端不变，不增加第二套任务或执行权威，不调整数据库 schema，不提交或发布。

## 实现

- `packages/contracts/src/collaboration-protocol.ts`：browser-safe 严格请求、响应、发现 schema，精确版本与必需能力协商，稳定错误码。
- `packages/collaboration/src/protocol.ts`：受信宿主参考入口，只调用现有 CollaborationWorkService，认证主体不能由 wire envelope 传入。
- `apps/api/src/collaboration-work.ts`：GET/POST `/api/v1/collaboration-protocol`，同一 Cordis work service；原资源 API 与协议 API 共用回执。
- `apps/api/src/app.ts`：新入口纳入现有会话认证前缀，复用真实 cookie 与工作身份解析。
- `tests/helpers/collaboration-protocol-conformance.ts`：与传输无关的共享验收场景；参考实现及 HTTP 入口分别在内存/PG 上执行。
- `tests/collaboration-protocol.test.ts`：共享场景、真实 TCP、关闭拒绝、内部错误净化；`tests/api-collaboration-work.test.ts` 补充真实登录后的跨入口回执验证。

能力声明只发布已实现的人类任务流程、交接、独立审核、Run 证据引用、命令回执、乐观并发与分页。没有将机器身份、联邦协作、自动派发、事件订阅或 Document 合并声明为可用。

## 验收

首轮共享协议场景通过，生产 cookie 集成发现新路径未列入既有 session guard，已补入受保护前缀；保留真实认证集成测试作为回归，不用测试 header 替代生产验收。

最终验证（2026-09-25）：

- 定向协议/B1/HTTP 集成共 3 文件、59 项通过，其中新增协议测试 35 项，PostgreSQL 用例实际运行；记录 `/tmp/keeco-stage3-targeted.log`。
- `npm run check` 的 lint、架构边界、服务端/工具/客户端类型检查通过。后端 325 文件通过、9 文件失败、3 文件跳过；3687 项通过、10 项失败、32 项跳过，耗时 523.35 秒；记录 `/tmp/keeco-stage3-full-check.log`。
- 与第二阶段 `/tmp/keeco-stage2-full-check.log` 逐项比较：新增失败 0、已消除失败 0。仍为原 10 项旧插件接口、协作事件和覆盖账本失败；覆盖账本仍报原 70 条定位/证据问题。没有通过恢复退役接口或削弱断言换取通过。
- 后端失败使 check 在客户端测试之前停止，因此本轮不声称客户端单元测试或整个 check 通过。原有客户端测试失败见 B1 验收记录，本轮没有前端源码修改。
- 单独执行 `npm run build:client` 通过（`/tmp/keeco-stage3-client-build.log`）；`npm run frontend:check` 只读验证原 3 份契约未变化（`/tmp/keeco-stage3-frontend-contract.log`），不表示业务迁移全部兼容。
- `npm run format:check` 仍报原 9 个非本轮修改文件，清单与 B1 相同（`/tmp/keeco-stage3-format.log`）；本轮文件格式检查与 `git diff --check` 通过。

共享测试包含进程内与 HTTP 两入口 × 内存与 PG 两存储。PG 恢复通过重建 service/store/HTTP host 并复用持久数据库验证，未模拟操作系统断电；HTTP 认证替身只用于传输矩阵，生产 cookie 回归另行通过。

## 继续推进

1. C2：版本化事件与断档恢复、成果来源与版本契约；同时补齐 B 阶段所需的 Agent 主体和委派权限，不将功能声明等同于授权。
2. C3：在具体 A2A/ACP/MCP adapter 中明确无损映射及不能表达的状态，并由独立实现通过共享套件。
3. C4：制定兼容窗口、历史任务与回执格式迁移及弃用流程，真实跨进程/跨组织故障验收。

C1 是标准化工作的可执行起点，不是第三阶段全部完成；内部多入口共享实现不满足独立外部实现互操作的最终门槛。
