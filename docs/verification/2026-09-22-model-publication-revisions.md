# 个人与组织模型的发布版本

## 本批落地

个人无需企业关系或模型管理权限，即可把自己有权使用的模型固定为 Agent 候选配置的依赖。团队和企业成员使用同一服务，按当前成员身份及模型 grant 授权，不增加个人/企业两套执行逻辑。

- 新接口 `POST /api/v1/models/:id/publication-revisions` 使用目录 ID 精确选择模型，请求体为空对象。返回模型标识、目录 ID、revision/route/policy digest，不返回供应商网络地址或密钥。未经认证返回 401，模型不存在或无使用权返回 404。原前端保持不变。
- `ModelPublicationRevisionService` 通过模型目录的实际使用权限和可用路由生成快照；`PgModelPublicationRevisionStore` 将其写入迁移 0090 的 `model_publication_revisions`。快照按租户和摘要去重，读回时重新校验结构与摘要，不更新既有版本。
- 快照只包含明确允许的无密钥语义：目录/供应商/路由标识、协议、上游模型、地址、配额与上下文限制、合规标签及派生摘要。密钥和密钥预览、目录更新时间不进入摘要，轮换密钥不改变发布版本。当前授权不会被固化为永久 grant。
- 捕获入口只接受 HTTP(S) 且不含 userinfo、查询参数或 fragment 的供应商地址，避免复制 URL 中的凭据。原供应商配置接口的兼容行为不变；不满足此约束的配置仍需先调整后再生成发布版本。
- API 的 `CandidateConfigurationService` 已接入数据库模型版本解析器。每次解析同时验证历史快照完整性、当前模型使用权和实时语义一致性。改变地址等语义后需要生成新版本，不能借解析接口改写已封存候选配置。
- 缺失解析器只阻止实际声明了对应依赖种类的候选；模型和 artifact 候选不再被未使用的 skill/agent 解析器阻断。skill/agent 依赖仍返回明确的 unavailable，未注入假解析结果。
- 发现并修复执行侧原有缺口：`agentPinAuthorityOf` 曾只传递模型名称，执行器只按名称重新选路由。现在保留发布目录、路由、供应商、协议、上游模型、地址和依赖版本摘要；新任务在接受前验证匹配。执行器只有一个语言模型槽位，多个模型依赖或重复 pin 被明确拒绝，不再默默只取第一项。
- 已封存 Run 后续派发仍保留原语义摘要复验和实时凭据读取，未改写历史 Run binding。个人空间清理按既有事务删除新表中的个人快照；共享范围的历史记录保持其所属范围。

## 验证证据

`tests/model-publication.pg.test.ts` 在独立 PostgreSQL schema 中使用真实注册 Cookie、个人/团队成员、模型管理接口和生产 API 组装：

1. 移除模型管理权限后，个人仍可捕获自有模型版本。匿名和另一个个人不能捕获；返回值及持久快照均不含凭据。
2. 同一模型反复捕获返回同一摘要，数据库只有一条记录。实际候选配置解析接口返回 201，持久闭包保存真实模型字段，生产 execution-plane 适配不再丢弃路由语义。
3. 密钥轮换仍解析原版本；地址改变后旧版本解析拒绝，新的捕获生成另一版本，历史候选闭包不变。
4. 团队成员只有在拥有当前模型 grant 时才可捕获/解析同一个版本；撤销 grant 后立即拒绝，已有版本记录不能绕过使用权。
5. 篡改已存快照地址会触发完整性失败，候选解析返回权威不可用；不继续使用损坏快照。
6. 完整注销个人账户时清理个人模型版本记录。

`tests/execution-binding-authority.test.ts` 覆盖发布前后六个路由语义字段的漂移、依赖摘要不匹配和多个模型依赖，拒绝时没有模型调用。原模型目录、账户注销、候选配置和生产执行接线一同回归：8 个文件、145 项通过，日志 `/tmp/keeco-model-publication-focused.log`。首轮发现缺少配置条目的错误消息被泛化，已恢复对应依赖 ID 后复验。

交付检查：

- `npm run check` 的 lint 与类型检查通过，后端首跑 2,928 项通过、11 项失败、26 项跳过。失败集中在 workflow import、collaboration、identity 三个文件，包含共享库 TRUNCATE 死锁、重复主键和运行/会话记录消失；当时观察到两个完整检查进程并行。日志 `/tmp/keeco-model-publication-check.log`，该次命令退出 1，不能报告为全绿。
- 首次仅复验失败文件仍遇到共享数据干扰；随后将上述三组 PG 测试改用每例独立 schema，移除共享表 TRUNCATE，并补齐协作测试连接清理，不修改业务断言或协作/身份领域逻辑。三个文件 96 项全部通过，期间另一个全量检查仍在运行。日志 `/tmp/keeco-model-publication-isolated-recheck.log`。
- URL 凭据过滤补充后的两项真实数据库集成复验通过，日志 `/tmp/keeco-model-publication-url-tests.log`；相应源码/测试 ESLint 通过。最终 `npm run typecheck`、前端 390 个文件/2,984 项测试及完整构建通过，日志分别为 `/tmp/keeco-model-publication-final-typecheck.log`、`/tmp/keeco-model-publication-client.log`、`/tmp/keeco-model-publication-final-build.log`。
- `npm run frontend:check` 通过，原前端 3 个契约基线未变。覆盖账本更新及只读校验通过：536 条原接口（95 implemented-unverified、440 partial、1 explicitly-unsupported），132 条 Node 新增路由、2 条未解析调用点、125 条标记项；这是共享工作区的静态盘点，不代表完整迁移完成。
- 格式检查先后发现共享工作区新增的 `docs/plans/2026-09-22-personal-device-network-design.md` 和 `docs/plans/2026-09-22-personal-device-network-implementation.md` 尚未格式化；只运行 Prettier 整理，不将文档内容归为本批成果。最终全库 `npm run format:check` 退出 0，日志 `/tmp/keeco-model-publication-final-format.log`；`git diff --check` 通过。隔离测试夹具另经 ESLint 退出 0，日志 `/tmp/keeco-model-publication-fixture-lint.log`。

## 尚未完成的范围

- 本批模型版本捕获与配置解析使用真实服务，但集成测试中的 artifact 构建、验证和批准仍为明确夹具。没有冒称完整自助构建、StartValidation、准入、发布、执行旅程已经完成，也没有调用真实模型厂商。
- Skill 精确依赖解析已在后续批次接通，见 [Skill 版本验证](2026-09-22-skill-publication-revisions.md)。Agent 依赖、插件包物化及验证套件执行仍需接通；已知入口不能继续用预置的 approved decision 证明可用。
- 执行时新增比较覆盖发布时的路由语义与依赖摘要。配额和策略仍按现有实时治理执行，本批不声称每个发布快照字段都成为运行时预算上限。
- 发布任务的目录 ID 已贯穿提交、恢复、派发和最终网络调用（见下节）。没有内部 invocation 的旧即时模型网关仍按名称选择，本批没有扩展其请求契约或变更前端；不能把发布执行链的精确选择结论套用于所有名称查询入口。
- 本批没有改写历史发布配置或旧 Run binding；缺少可证明模型语义的发布配置会拒绝新任务，需要重新解析/发布。

## 后续补齐：精确目录贯穿任务执行

- `ExecutionBindingAuthority` 新提交使用发布闭包的目录 ID，恢复及派发复验使用 Run binding 的目录 ID；`modelAuthorityOf` 接到 ID 时只查该条记录，不重试名称。`InvocationContext` 从持久绑定派生 `modelCatalogId`，插件上下文保留该字段。
- `createDispatchModelClient` 对内部 invocation 要求模型名称、目录 ID、语义摘要完整，缺一即在目录/默认解析前拒绝。最终调用按目录 ID 复验当前授权与语义，配额、适配器和计量使用同一结果；凭据继续实时读取，正常轮换不修改发布摘要。
- 原持久 Run binding 已包含目录 ID，本批不修改数据库迁移或历史绑定。没有内部 invocation 的即时调用保留原有名称/默认解析语义。

新增证据：

1. `tests/execution-binding-authority.test.ts` 验证同名模型下新任务接纳、已有绑定恢复、派发复验均将同一目录 ID 传给模型权威，最终 invocation 仍带该 ID。
2. `tests/dispatch-model-client.test.ts` 使用两个真实本地 HTTP 服务。显式让名称查询和默认查询抛错后，选中的个人模型仍正常调用，配额收到同一目录；轮换凭据仍正常；删除选定目录后拒绝，另一同名共享模型始终零请求。另验证内部上下文缺失名称、目录 ID 或摘要时零解析、零调用。
3. `tests/model-publication.pg.test.ts` 使用隔离 PostgreSQL schema、真实注册 Cookie、真实个人/共享目录、实际模型版本及候选配置。移除管理员权限后提交任务，关闭提交 worker，再创建新的生产 worker，从数据库恢复并执行；最终持久绑定保持个人目录 ID，个人 HTTP 服务收到正确的上游模型与凭据，共享服务零请求。API 随后重新组装，原密钥轮换、地址漂移、快照不可变和注销清理断言继续通过。这是 worker 组装关闭/重建，不是独立 OS 进程崩溃或真实厂商验收；artifact 和批准仍为上述明确夹具。

定向检查：4 个文件 87 项通过（`/tmp/keeco-exact-model-focused.log`）；新增的数据库/worker 恢复集成 1 个文件 2 项通过（`/tmp/keeco-exact-model-pg.log`）。

本轮完整 `npm run check` 首跑退出 1：lint 与类型检查通过，后端 2,886 项通过、62 项失败、26 项跳过（`/tmp/keeco-exact-model-check.log`）。62 项失败均发生于十组旧测试的 TRUNCATE 初始化：共享工作区新增 0091 为 `agent_executions.native_run_id` 添加外键后，旧清理语句遗漏引用任务的执行记录和插件 pin 表。补齐对应清理范围，未修改业务断言。

第一次复验又发现已应用的 0091 文件在本轮检查期间发生变更，导致迁移校验拒绝（`/tmp/keeco-exact-model-fixture-recheck.log`，63 项失败、67 项通过）。通过与数据库保存的 SHA-256 比较，确认只恢复 `REFERENCES agent_runs(id)` 即可精确还原原文件；保持历史校验记录不变，将当前工作区取消该外键的后续语义追加到 `0092_native_execution_reference.sql`。这保留当前执行记录设计，同时恢复已有数据库的可升级性，不把改写历史迁移作为修复手段。新迁移在既有数据库实际执行后，十个文件 130 项全部通过，日志 `/tmp/keeco-exact-model-migration-recheck.log`。

期间补跑 lint 通过；类型检查曾遇到共享工作区 `apps/cli/src/worker.ts` 的 `Context.dispose` 类型错误，之后该文件已由并行工作修正，本批没有改写其实现。后续门槛结果见下方补录；不同轮次复验不等于一次完整命令全绿。

后续补录：

- 新建隔离 schema 上的模型发布/worker 恢复与 automation 持久化集成共 14 项通过，日志 `/tmp/keeco-exact-model-fresh-schema.log`，补充证明从零应用 0091/0092 的路径；十文件复验则覆盖已应用旧 0091 的升级路径。
- 后续类型检查、前端 390 个文件/2,984 项及完整构建通过。命令最后因共享工作区 15 个文件格式问题退出 1；摘要记录 `/tmp/keeco-exact-model-remaining-checks-summary.log`（仅保留关键输出，并非完整 stdout）。这些文件只做 Prettier 整理，不将并行开发业务内容归为本批成果。一次格式复验仍发现继续变化的 `apps/api/src/automations.ts`，见 `/tmp/keeco-exact-model-final-format.log`；随后再整理并核对最终门槛。
- 原前端三个契约基线未变。账本在并行路由移动后重新生成并只读验证通过，当前快照为 536 条原接口（95 implemented-unverified、440 partial、1 explicitly-unsupported），139 条 Node 新增路由、2 条未解析调用点、125 条标记项。最终记录 `/tmp/keeco-exact-model-coverage-verified.log`。新增路由来自共享工作区整体，数量不作为兼容性完成证据。
- 最终全库 `npm run format:check` 退出 0，日志 `/tmp/keeco-exact-model-final-format2.log`；`git diff --check` 通过。本轮没有取得单次完整 `npm run check` 全绿，保留首跑失败和后续复验的区别；完整迁移及自助发布仍未交付。
