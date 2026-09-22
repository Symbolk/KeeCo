**KeeCo 系统与迁移审查 — 2026-09-22**

结论：当前已经形成有实际领域实现和较多测试的 Node.js 系统，但尚不能据此宣布完整迁移完成或进入旧系统退役。主要风险集中在认证主体与资源范围、生产装配与领域测试的差异、接口成功响应与真实业务效果不一致，以及验收账本的完成口径。

本轮没有修改产品代码、前端、迁移脚本或验收状态，没有提交或发布。新增本报告；复现脚本与检查日志保存在 [.local/reviews/2026-09-22-system-review](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review)。独立 PG 反例使用本地集成库内随机命名的专属 schema，已清理；未读取旧生产数据或调用真实收费模型/外发渠道。

审查范围：README、架构/迁移计划和覆盖账本、原前端契约基线、API 身份和资源守卫、个人/企业身份、Run/协作/Skill 装配、worker 派发、计量、删除、关闭和门禁。不是逐行审完全部文件，也不是 536 个旧接口逐项端到端验收。重点结论分别标为“复现”或“源码确认”，不以文档自报代替证据。

工作区在审查期间有其他会话持续修改和提交；记录时 HEAD 为 `23ad85e`，另有大量未提交改动。因此测试数字对应本轮具体运行快照，不表示后续工作区仍完全相同。初轮 lint 的 8 个错误已被其他会话修复，末轮重新运行 check 后的阻断如下。

**本轮验证结果**

| 检查                                  | 实际结果                                                 | 解释                                                                                                                   |
| ------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `npm run check`（末轮）               | 失败，停在 typecheck                                     | `tests/channel-launcher.test.ts:63` 两个隐式 any；`tests/enterprise-codes.test.ts:47` Promise/PromiseLike 返回类型不符 |
| 后端 `npm test`                       | 2840 通过、1 失败、26 跳过；249 文件通过、1 失败、2 跳过 | 唯一失败是 API 覆盖账本与当前源码不一致；包含已配置的本地 PG 测试                                                      |
| 前端 `npm run test:client`            | 390 文件、2984 测试通过                                  | 证明已有前端测试通过，不证明后端业务完整兼容                                                                           |
| `npm run build`                       | 通过                                                     | 服务端及原前端产物均构建成功                                                                                           |
| `npm run frontend:check`              | 3 个原始契约文件摘要一致                                 | 基线本身仅包含 client.ts、collaborationChannel.ts、apiProxyTarget.ts                                                   |
| `node scripts/check-boundaries.mjs`   | 通过                                                     | 扫描 1633 文件；Node-only、YAML、包依赖及 browser-safe 守卫通过                                                        |
| `node scripts/check-api-coverage.mjs` | 23 错误                                                  | memory-workbench 的 10 处行号漂移、13 条验收源码摘要失配；不能只更新行号消除验收失效                                   |
| `npm run format:check`                | 失败，11 个文件                                          | 详细文件列表在日志；未自动格式化他人的工作区                                                                           |

日志： [末轮 check](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-check-final-20260922.log)、[后端测试](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-backend-tests-20260922.log)、[前端测试](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-client-tests-20260922.log)、[构建](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-build-20260922.log)、[格式](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-format-20260922.log)。后端运行期间检测到其他会话另启定向 vitest，本轮没有出现额外 PG 用例失败，但不把共享测试库视为完全隔离的验证环境。

**具体发现（P1 应在对外开放或切换前修复；P2 纳入本轮收口）**

1. **[P1，复现] 原生 Run 读写授权使用启动租户，而非请求主体。**

   [runs.ts:157](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/runs.ts:157) 的列表使用固定 scope，详情/事件/检查点及 cancel/rewind 也仅比较这个 scope。全局钩子只验证登录，`principalOf` 仅用于提交。使用真实 SessionGuard 和真实 Run 路由、内存账本预置 local 租户运行后，另一个 personal 租户会话可以 GET 列表/事件，POST cancel 返回 200 并将该运行变成 canceled。没有 owner、participant 或操作权限判定。

   修复：每个读写入口先证明当前主体对目标 tenant/workspace/run 的访问权；列表从授权范围查询，不能先查全量再依赖前端隐藏。补跨租户、同租户不同用户、事件与取消/回退的反例。证据：[复现日志](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-probes-20260922.log)。

2. **[P1，复现] 原生协作读接口绕过成员隔离。**

   [collaborations.ts:343](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/collaborations.ts:343) 的消息读取仅检查协作存在；列表、详情、事件和 SSE 同样没有调用成员守卫。写操作存在的 `requireAction` 不覆盖这些读取。通过完整 `buildApp` 注册两个不同 personal 租户，A 创建协作并写入消息，B 未受邀请仍可读取 A 的标题、消息原文和事件（全部 200）。SSE 还缺少连接存续期的会话/成员撤权检查。

   修复：原生 REST/SSE 与旧 WS 共用资源授权规则；列表按成员过滤，建立订阅后持续复验。复现同上，测试未连接生产服务。

3. **[P1，复现] 自助注册产生新租户，但执行与协作服务仍固定在配置租户。**

   [app.ts:443](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/app.ts:443) 将 `config.runtime.tenantId/workspaceId` 注入唯一的 Run/CollaborationService。注册得到 `tnt_*` 后，`POST /api/v1/runs` 返回 403 `principal_missing`，原因是执行授权层要求主体租户等于服务 scope。创建协作却返回 201，把 personal 用户的协作写到了 `local` 租户。这里既有可用性故障，也有错误的数据归属。

   修复：采用按请求/运行持久主体选择的作用域，或明确的租户服务解析器；保持权限校验，不通过放开 scope 判断绕过错误。验收“注册→登录→协作→真实执行→重启恢复”完整路径。

4. **[P1，源码确认] Skill 指令端口没有接入生产运行服务。**

   [app.ts:1504](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/app.ts:1504) 仅传入 resolver/revalidator；[execution-binding.ts:78](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/execution-binding.ts:78) 只暴露这两个方法，没有代理领域权威已有的 `instructionsFor`。worker 也未传 `instructions`。而 [service.ts:621](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/agent-runtime/src/service.ts:621) 对任何非空 `binding.skills` 都要求该端口，否则将运行失败为 `model_unavailable`，不会发模型请求。

   领域测试 `tests/execution-binding-authority.test.ts:648` 显式传入 `instructions: authority`，因此测试通过不能证明应用装配正确。修复：官方 Cordis 服务暴露该领域端口并在 API/worker 两种组合中注入，补经真实应用入口执行已发布 Skill Agent 的测试。

5. **[P1，PG 机制复现＋源码确认] 独立 worker 会领取无法执行的工作，并把它结算为失败。**

   [worker.ts:220](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/worker.ts:220) 固定 `createPluginTarget([])`，没有 API 中的 Office/MCP 执行器注册。[pg.ts:507](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/agent-runtime/src/store/pg.ts:507) 先从共享 outbox 无条件领取最早任务；目标选择失败后并不退回队列，而由运行服务落失败回执。

   在专属 PG schema 中，API 侧运行已成功产生 `review.only-api` 工具调用；启动真实 `composeExecutionWorker` 领取后，该调用从 intended 变为 failed / `no_execution_target`，实际工具执行次数为 0。该反例使用自定义测试能力及 trustedLocal 测试入口证明领取/结算机制；生产 Office/MCP 注册缺失由源码确认，未声称实测外部 MCP 服务。

   同一 worker 的 [服务装配:297](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/worker.ts:297) 还缺少 API 的 history reader 和 Agent Context，带历史引用的后续模型步骤会触发 `history_unavailable`，上下文策略也与 API 不一致。修复：共享业务组合代码，并在领取事务内按可服务的范围/能力筛选；不能靠失败回执充当路由。证据：[worker 反例](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-worker-probe-20260922.log)。

6. **[P1，源码确认] worker 的模型调用跳过 API 已有的配额、计量和追踪。**

   [worker.ts:178](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/execution-plane/src/worker.ts:178) 直接创建 dispatch model client，未提供 `onQuota` 或 `wrap`；API 的对应装配在 [app.ts:1314](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/app.ts:1314) 执行供应商 RPM 限额，并在后续 wrap 中写 usage 和 trace。两个进程消费同一账本，使同一种用户调用是否计费、是否限流取决于谁抢到任务。

   源码注释已承认“registered gap”，但记录缺口并不使 worker 可与 API 等价部署。修复：将配额、账单和追踪绑定到共享调用执行组合；用 API 提交、worker 执行的真实 PG 测试断言一次计量、重试去重、超限拒绝和流取消结算。

7. **[P1，复现] 多个写接口返回成功，却没有业务效果。**

   [residual.ts:66](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/residual.ts:66) 的网关安全策略 upsert 只返回 `{status:'accepted'}`，GET 始终为空；组织同步 apply 生成随机 runId 但不建任务；Skill import 返回 201/submitted 但不持久化。类似模式还有 settings、usage exports/recalculations、协作删除/资源 reconcile、告警动作等。

   调用真实 residual 路由，安全策略 POST=200、随后 GET 仍 `policies:[]`；组织同步=200、Skill 导入=201；这些请求的数据库访问次数为 0，即使注入的 authorize 恒为 false 也不影响上述响应。此问题不是“接口不存在”，而是用户获得了错误的成功反馈，尤其安全策略会造成错误预期。

   修复：接入真实持久领域服务并验证权限、幂等和结果回读；完成前明确返回未实现/不可用，保留迁移缺口。证据：[PG 与 residual 反例日志](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-pg-probe-20260922.log)。

8. **[P1，PG 复现] personal purge 对已有业务数据不成立。**

   [identity/pg.ts:532](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/pg.ts:532) 删除部分身份表后直接删租户，没有处理 WebSearch 的租户外键。注册个人用户并保存一条 websearch_policies 后，purge 抛出 PostgreSQL `23503 / websearch_policies_tenant_id_fkey`，事务回滚；这是合法使用后无法删除的路径。

   移除该测试 policy、插入制品记录再 purge，返回 `{ok:true}`，但 artifacts 中的记录和 tenant_id 原样保留。接口契约注释虽承认只清身份域，用户入口和推进计划却描述“整个 personal 空间删除”。删除身份锚点后，业务数据与字节清理没有可恢复编排。

   修复：由跨域删除任务协调冻结写入、停止执行、各域清理及字节 GC；完成前保留可查询删除状态，不提前返回整体成功。对 WebSearch、制品、Document、模型凭据、记忆和在途任务分别验收。事务整体回滚是正确的，不应以关闭 FK 绕过问题。证据同上。

9. **[P1，复现] 同邮箱组织账户会遮蔽新注册的个人账户。**

   注册明确允许同邮箱同时拥有组织和个人身份，但 [identity/service.ts:227](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/identity/src/service.ts:227) 在校验密码前，用 `configuredTenantUser ?? personalUser` 选定唯一用户。配置租户存在该邮箱时，personal 分支永不参与。

   实测：先建 local 组织身份，再以相同邮箱、不同密码注册个人身份，注册成功；使用个人密码再次登录返回 `E100002`。注册时自动创建的 session 掩盖了首次退出后无法登录的问题。

   修复：明确登录时的租户/身份选择与候选激活契约，不能以固定租户优先替代消歧；补同邮箱两身份、两密码、停用其中一个及企业加入后的登录测试。

10. **[P2，源码确认] accepted 账本混淆了“已处理错误响应”和“业务迁移完成”。**

    [api-coverage.json:15799](/Users/zhpeng/workspace/projects/code/company/KeeCo/docs/migration/api-coverage.json:15799) 将自动化创建标为 accepted、gaps 为空；其 [验收脚本:70](/Users/zhpeng/workspace/projects/code/company/KeeCo/scripts/acceptance/p19-live-batch5-revealed.mjs:70) 明确要求固定 501 才通过。实际 [automations.ts:45](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/automations.ts:45) 仍是未迁移占位。

    因此“535 accepted + 1 unsupported”不能解释成 535 个业务接口已完成。未实现接口的诚实错误可以通过错误契约测试，但不能清除业务验收缺口。修复：分别记录 route/wire、授权、业务效果、恢复、数据迁移和旧页面验收，成功状态必须有写入→回读或可观察副作用，不以预期 501 关闭功能迁移。

11. **[P2，复现] dispatchAll 并发调用可以突破单服务并发上限。**

    [service.ts:1001](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/agent-runtime/src/service.ts:1001) 在 `await claimDispatch` 前检查 `dispatchTasks.size`，没有预占容量或串行领取。对同一个 service 同时调用两次 dispatchAll，在 `maxConcurrentAttempts=1` 时实际进入两路阻塞模型调用。worker 的 `runOnce()` 也不通过 start() 的 single-flight 门。

    当前 API 定时泵大多通过外层 single-flight 降低暴露，但领域承诺“per-service capacity”并未成立，直接调用/worker 混用会越界。修复：在 await 前获得共享信号量令牌，领取失败释放；用重叠 dispatchAll 的测试验证上限。复现脚本：[concurrency](/Users/zhpeng/workspace/projects/code/company/KeeCo/.local/reviews/2026-09-22-system-review/keeco-review-concurrency-20260922.mjs)。

12. **[P2，源码确认] 关闭流程前半段失败会跳过后续资源清理。**

    [app.ts:1874](/Users/zhpeng/workspace/projects/code/company/KeeCo/apps/api/src/app.ts:1874) 依次 await nonModelUsage、installedMcp、officeRuntime 和 computeHost 的关闭；只有它们全部成功才进入后面的 allSettled。任何一个拒绝都会跳过 memory、runtime、sandbox、Redis 和 pool 的清理。入口捕获关闭失败后又清掉强制退出计时器，仍存活的资源可能阻止进程结束。

    修复：遵守依赖顺序，但每个阶段收集错误并继续清理独立资源；最末聚合报告失败。用真实组合根分别注入每个 owner 的 close 拒绝，断言其他 owner 均被调用。worker 的资源报告单测不能代替 API 关闭路径的覆盖。

13. **[P2，源码确认] context.compact 记录“已压缩/丢弃”，实际只做计数和写事件。**

    [collaboration/service.ts:1507](/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/collaboration/src/service.ts:1507) 将当前上下文数量命名为 dropped，随后追加 started/completed 事件并返回 compacted；未修改上下文窗口、持久摘要或后续 prompt 的引用范围。`memoryStatus:'unavailable'` 不能解释虚假的 dropped 数值，也不能证明手动压缩功能完成。

    修复：把命令接到真正影响下一次模型上下文的压缩操作，并以处理前后的条目/字符数和实际请求验证；尚不支持时明确拒绝，不发 completed/drop 成功事实。

**迁移阶段判断**

| 范围                   | 已有可靠证据                                                        | 仍不宜关闭的部分                                                                       |
| ---------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 工程与边界             | 官方 Cordis、Node-only、browser-safe 守卫、原前端构建、迁移校验框架 | 全域插件所有者与失败清理；工作区完整门禁                                               |
| 执行与协作             | PG 调用账本、outbox、恢复/副作用规则及大量测试                      | 生产 Skill 装配、worker 等价性、租户/成员隔离、手动压缩真实语义；不能仅沿用 S1“已收口” |
| 身份与平台             | 登录会话、角色目录、注册、企业码、模型/插件等领域                   | ToC 完整执行路径、同邮箱登录、跨租户授权、计量/配额一致性、真实业务写效果              |
| Document/存储/企业形态 | 制品及 Document 领域、存储端口和相关测试                            | 跨域删除、字节与元数据一致恢复、多副本端到端；本轮未进行 Office 视觉与全格式验收       |
| 数据切换/Go 退役       | 数据清单、迁移工具和切换手册存在                                    | 机器账本没有反映出全域演练、停写和退役已完成；不能由 API 数量推导数据已迁移            |

对现有数据账本统计：仅生产 migration set 的 418 个历史表候选，283 为 discovered、135 为 mapped；52 个 writer 全部 discovered；13 个 file-source 全部 mapped；168 个 tool 中 163 discovered、5 mapped。它们是源码历史候选/盘点状态，不是实时数据库表数，也不否定单个领域已有额外迁移工具或独立演练。它们说明当前总账不足以证明全系统数据迁移完成。

[cutover-runbook.md](/Users/zhpeng/workspace/projects/code/company/KeeCo/docs/migration/cutover-runbook.md) 仍标为初版骨架，包含未冻结的阈值、执行人、观察窗口以及切换后新写入如何回到旧系统的待定方案。进入切换前需要源/目标快照对账、文件字节与密文可读性、单写方停用证据、恢复实演和明确的新数据回迁策略。

**建议的处理顺序**

先修 R1/R2 的未授权读取和运行控制，并统一 R3 的主体作用域；再一起补齐 R4—R6 的执行组合，用同一发布 Agent 验证 API 与 worker 的模型、Skill、工具、历史、计量和取消结果相同。随后处理 R7 的无效果成功响应、R8/R9 的个人账户生命周期，修正 R10 的验收定义。R11—R13 与关闭失败/恢复测试一起收口，最后重跑全量门禁、原页面流程和数据隔离演练。

应保留现有账本、领域服务和测试基础，针对组合边界修复。无需为了上述问题重写前端、引入旧 Go 代理或另造 Cordis 内核。完整切换的验收单位应是“真实用户完成业务并能撤权、恢复和对账”，而不只是路由存在、单测数量或脚本退出 0。
