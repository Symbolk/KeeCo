# 统一 Session 设计复核与交接边界

综合交接入口：[Harness—Session 全系统设计](../docs/plans/2026-09-29-harness-session-system-design.md)。本次补充通用执行契约及 24 条 HC 覆盖检查，保持原 14 个实施工作包。

日期：2026-09-29。范围：本轮设计文档与定向源码阅读；不是完整生产代码审计、测试通过或部署结论。

## 已完成的设计复核

| 易冲突点                                          | 收口决定                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 旧 U1 把协作行当最终身份；新方案要求中性根        | 旧计划头部标明退役方向；新 Session 为产品根，保留历史 U1 代码事实供迁移            |
| “单一运行时”可能被误解为所有图都要变成 Agent 循环 | 一个执行权威、多个封存纯策略；保留 GraphDriver 的正确算法，禁止同 Run 双驱动       |
| 产品 Session 与 Harness 日志共用名称              | 类型和生命周期分开；新 Run 从已授权产品事实构建运行上下文                          |
| 运行动态增加能力与不可变 pin 冲突                 | DC 深读修正：绑定内能力下一 Step 展开；真正扩大上限/新发布才新绑定，旧调用实现固定 |
| 固定 publication 可能误写成固定进程 generation    | 内容身份跨进程保持，接管实例生成新 generation，新 attempt 记新归属，旧证据不改     |
| 过滤事件会让客户端误报 seq 缺口                   | 内部顺序和外部 ACL-bound opaque cursor 分开；policyRevision 变化重建可见投影       |
| queued ACK 被误显示成已进入当前轮                 | queue 独立投影，claim 后才进下一轮正式历史；advance/steer 各有明确反馈             |
| 表面 UI 结束掩盖外部未知/资源未清理               | 执行、效果、连接、清理、产物分别表达；未知效果不自动重发                           |
| 多人上下文混合导致私密信息派生泄露                | audience 在读取/上下文/摘要/检索/输出投影中一致生效，不依赖模型自律                |
| 导出文件与 PG 被假设为一个事务                    | staging→验证→提交元数据→available；真实字节可读后才出现下载                        |
| 静态原型固定五阶段变成通用流程                    | 生产时间线由真实事件驱动；阶段计划只在有实际计划时按需出现                         |
| 根工程指令仍冻结前端                              | CLAUDE.md 增加仅适用于后续明确指派的统一会话任务的范围说明，不自动启动研发         |

## 代码事实的阅读落点

- `apps/api/src/assistant-sessions.ts` 的 ensureCollaborationIdentity、提交token/事务和队列；`apps/api/src/app.ts` 的静态租户边界接线。
- `packages/collaboration/src/domain.ts` / service.ts 的 kind、outer状态、submitRun/startAttempt，以及资源版本引用。
- `packages/agent-runtime/src/domain/state.ts`、store/port.ts 的 Run/Call/Attempt、executionKind 与持久准入。
- `packages/plugin-platform/src/session-persistence.ts` 的 run-bound fence 与持久日志；run-ledger 的输入证据。
- `packages/execution-plane/src/harness/run-orchestrator.ts` 的 legacy/bridge 分支，workflow-runtime/interactions 的既有图适配。
- `packages/storage/src/runtime-admission.ts` 的单进程试运行限制，不能据此假设多副本可用。
- `src/client/app/assistant/sessionReducer.ts` 和 `src/client/shared/api/collaborationRuntime.ts` 的不同状态面。
- artifacts/types 与 collaboration/resources 的真实内容引用；服务端 `packages/ids/src/index.ts` 的 UUID-v7 签发。

源码可能继续由其他任务更新；US01 必须重新核对，不能把本轮阅读当成未来执行时的文件快照。

## 文档完整性

首轮交付曾完成纯文本作者检查：14 个 US 工作包、75 个验收编号。后续 [DSH/Codex 深读](DSH-CODEX-DEEP-REVIEW.md) 补充 10 个 DC 验收场景，仍属原工作包。作者检查不运行任何项目代码、业务测试或探针。

原固定源码来源锁继续保留；本轮补充 Codex控制/附件、DSH事实日志、ZCode fork/产物与 OpenClaw路由/队列边界的官方引用。未运行上游项目，也不声称端到端操作过所有原版产品。

## 明确未完成

- 新 Session 业务包、数据迁移、统一 API/UI、全入口收敛尚未在本轮实施。
- 多进程竞争、实际工具/模型闭环、下载、多用户权限、故障恢复和数据切换尚未按新矩阵验证。
- 主机级和数据库级 HA 依赖后续基础设施，不由设计文档或单机启动证明。
- CRDT/OT、任意第三方动态 UI、跨租户会话共享不纳入默认实现；版本化文本协同、白名单 GenUI、同租户成员权限必须完整实现。

研发入口：[智能体提示词](UNIFIED-SESSION-AGENT-PROMPT.md)。唯一实施状态：KEECO-RUNTIME-STATUS.md（历史文档已清理：`KEECO-RUNTIME-STATUS.md`）。

## Harness 全系统综合复核补充

- 安装服务、默认入口 execution_binding、原生版本管理和 observer 已出现新代码。早期审查缺口必须按当前基线重新核对；有符号不能证明端到端完成，也不能机械重写。
- 当前 controlVersion 改变后拒绝旧绑定，与目标“内容 pin 保留且仍获授权时可运行”需要显式过渡策略；不得直接删除现有拒绝保护。
- pin、嵌套模型、模型流结束、全局重试/预算、持久等待与唤醒均归入 Harness 契约，复用现有执行账本。
- 结果先到与等待先到都要恢复；PG 结果/outbox 加 CAS 唤醒，进程 Promise 或 Redis 通知不作为等待权威。
- 实际工具效果、输出校验、界面渲染和资源清理分开，不用一个“失败”触发所有调用重试。
- UI 与受理/事件同步研发；新增 UX §11 描述复杂真实流程，保留局部等待、运行中补充、冲突和外部未知。
- 24 条 HC 是系统覆盖检查，85 条 US 是具体断言，仍使用 US01—US14 唯一实施顺序。二者均未在本轮执行。

本次纯文本作者检查：新总设计与九份配套文档的相对链接均存在；14 个 US 工作包、24 个 HC 检查项及 85 个原验收编号无重复。此检查仅核对文档结构，不运行业务代码或证明契约正确性。

## Session 动态内容补充复核

决策：追加来源事实，以类型化修订/依赖关系产生有效内容；复用资源和执行所有者，不新增通用内容引擎。相比只存最后一份文本，这增加版本和失效处理成本，但支持追溯与可靠续行；相比为每类内容另建执行状态机，维持单一准入与控制路径。

重点边界：内容撤回不撤销效果；解绑不删除资源；当前权限覆盖历史引用与派生数量；GenUI可显示不等于可执行；摘要不替代权威状态；多模态被请求使用不等于理解；分支不继承待执行授权；失败尝试不拼接；当前工作视图不成为新账本。投影滞后期间派发/交付直接检查依赖版本，扩展schema缺失仅隔离受影响内容。

新增 SC01—SC08，当前共93条US场景、24条HC检查，仍用14个工作包。本次修改仅为设计和交接，未执行项目验证。较早章节的85条计数保留为此前检查记录。

动态内容范围呈现修正：明确将16类动态内容写入Session契约§2.1，§12仅负责其演进规则；总设计§5.4、UX§1.1、Session专题及研发提示词直接引用该清单。避免把“包含哪些内容”藏在后附契约中。业务实现与验收状态不变。

## 原始协作概念退役决定

用户明确：不保留原始协作概念，但能力保留。替代旧“协作包收缩为可选领域”方案；成员/委托/指派/审阅归Session，文档/产物归既有服务，唯一运行账本不变。增加迁移与消费者切换成本，换取无双身份/双成员/outer-run。原绑定镜像代码只作过渡，US08/11需按新门槛复核；B01/M06与HC20增加退役断言，不增加编号。历史数据/发布pin/未决效果保留，无全局重命名或即刻删除。本次未修改业务代码。

Assistant边界补充：与Collaboration同样退出产品/业务领域；不能只将其定义为默认模式而保留专用服务、表写者、API/store和路由。迁移到Session后统一消费者；旧来源alias/只读数据保留核对，标准模型role="assistant"保留协议语义。US11和M05/M06明确覆盖，验收数量不变；本次不改业务代码。
