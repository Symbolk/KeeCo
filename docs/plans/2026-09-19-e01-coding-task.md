# E01 编码任务：执行授权闭环

你负责实际编码，Codex 负责架构审查和共享集成验收。请连续实现下面两个里程碑，不停在计划，完成后给出精确文件/行为/验证/残留。工作目录为本仓库；先读 AGENTS.md、README.md、docs/architecture.md、2026-09-17-system-refactoring.md §3.8—3.10、2026-09-19-migration-dispatch.md。当前无 Git HEAD，不执行 reset/clean/commit。

## 所有权与执行规则

你独占 agent-runtime、collaboration、agent-platform、model-gateway 执行绑定增量，以及 API app/runs/collaborations/collaboration-ws 接线和对应测试。identity、skills、plugin-platform 仅必要授权查询。新迁移从 0037 起，取号先检查；只新增 forward-only，不改历史迁移。可写 docs/verification/E01.md 和 docs/plans/2026-09-19-e01-contract.md。其他工具正在改部署及接口账本，不碰其文件。根 manifests、锁文件、tsconfig 如有需要在报告中给出具体改法并等待集成人，不直接修改。前端不可改。

Node 路径为 /Users/zhpeng/.nvm/versions/node/v24.18.0/bin。不要跑共享 PG、全量 npm test/check、全仓 format、生产迁移。可运行 build/typecheck 与明确内存/回环测试。先确认测试不重置共享数据库。需要 PG 测试的代码可以编写，交 Codex 串行执行。真实配置/密钥不读不打印。用户授权编码，不要求再请求执行本任务的许可。

## 里程碑一：资源范围

apps/api/src/runs.ts 的 cancel/rewind 缺少 GET/events/checkpoints 已有 tenantId/workspaceId 检查。补齐无身份、异租户、异工作区、允许范围的真实路由反例，证明拒绝时零状态变更、零取消或回退副作用。复用既有权限错误风格，不借新增前端必填字段绕过原契约。完成这个小里程碑先记录，再继续下项。

## 里程碑二：真实执行绑定

当前 app.ts 用 runtime.workerId 作为模型 userId；AgentRunService 没生产 admission；CollaborationService 没 publishedAgents；默认 resolver 返回 prompt + 空 tools。这些不能靠只替换一个 ID 修完。

1. 写精简契约到 e01-contract：服务端 ExecutionPrincipal（tenant/workspace、subject、来源及委派来源）；版本化不可变 ExecutionBinding（身份、Agent/installation/release/revision/candidate/decision 与摘要、安装版本、模型引用、工具 capability/版本/插件安装/操作权限、技能修订/内容摘要、预算、目标要求、编译版本及 closure digest）。HTTP/WS 从已认证上下文生成，worker 只承担租约，客户端 body 不可信。
2. 提交解析 resolveForSubmission，调用前 revalidateForDispatch。缺服务/绑定/未知能力/摘要漂移 fail closed。持久真实主体和绑定，恢复不依赖 Cookie/request/进程 Map。自由 Run 也不能留下认证模式绕过口。
3. 已安装 Agent 必须遵守 agent_installations.releaseId pin。具体 release→revision→candidate/decision 互证范围/摘要/批准有效性，撤销不偷偷降级。现有 resolvePublishedConfig 取最新 live release 不够。模型、工具和技能配置必须真正影响调用，不能只拼 prompt。
4. 复用既有 canonicalSpec/候选闭包/技能不可变修订/插件 resolution。缺失图语义明确拒绝并报告，不能忽略 graph 节点跑通用 loop。v1 技能加载 instructionTemplate；v2 经制品读取并校验字节摘要，未 resolution/撤销/字节缺失不得执行。技能不扩大插件操作权限。
5. 每次模型/工具调用由账本 DispatchClaim 提供可信 run/call/attempt/generation/绑定上下文。授权、配额、adapter、计量消费同一次模型解析，修复现有外层和 createDatabaseModelClient 内层双 resolve 竞争。调用边界解密，密钥轮换可用；路由/模型版本漂移明确拒绝或产生审计新绑定，不静默变更语义。凭据不得入绑定/事件/transcript/错误。
6. Run/外层/分支在可领取前原子持久绑定。memory/PG 一致。幂等摘要和作用域涵盖主体/语义，重试返回原绑定，新发布不能改变已接收请求；不同主体不能借相同 key 接管。retry/waiting_input/resume/rewind/分支重建继承原主体与修订并重新验证撤销。
7. 旧终态继续可读；缺绑定旧活动 Run 在认证生产模式拒绝自动续执行并给出可审计隔离/显式迁移办法，不伪造用户。退出会话/观察断线不等于取消已持久 Run；禁用账号、撤销发布/安装/model grant/plugin operation/skill 阻止后续调用。已产生外部副作用继续遵守 unknown/迟到回执规则，不假称取消成功。
8. 所有上层能力以官方 Cordis 插件提供，bootstrap 只装配，不新增自研 runtime/DI，不扩大 app.ts 业务构造图。可在领域包 src/plugin.ts 暴露服务。不要用 Context/effect 假装持久执行权威或安全隔离。

## 最小验收

- 两用户并发，私有模型/供应商/工具/技能/计量主体隔离；伪造 body、同幂等 key、已知他人 Run ID 无法越权。
- HTTP 自由 Run/协作、WS 单/多 Agent、waiting_input、retry/resume 都无默认绑定绕过。
- 接收后派发前分别撤销账号、批准/release、installation、model grant、plugin operation、skill：零新外部调用；依赖服务异常同样拒绝。
- 安装 pin 旧 release、新发布与草稿变化不漂移；两不同发布配置实际影响模型/工具/技能；unsupported graph 不静默忽略。
- 持久绑定后首调用前、只创建一条分支、回执持久但 driver 未推进三个断点重建服务，身份/版本/计量一致且不重复副作用。PG 测试交集成人执行。
- 密钥轮换、路由竞争、迟到回执、旧活动行、匿名/跨 tenant/workspace 均有反例；保留已有 WS 会话撤销行为。

报告诚实区分 mock、本地独立对端、真实供应商，缺实测不得写成完成。可拆分增量但不得为过测试削弱要求或删现有测试。
