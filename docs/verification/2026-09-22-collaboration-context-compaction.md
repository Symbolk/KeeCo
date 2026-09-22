# 协作公共历史与持久压缩验证

本批把协作公共历史及手动压缩接入实际模型输入，不代表完整上下文、记忆产品或 S0—S4 已验收。

## 实际行为

- 新外层 Run 在创建事务中捕获此前已提交的公共消息、运行提示与公开结果。原生 Run 保存绑定来源摘要的服务端引用；请求不能自己声明上下文来源。后发消息不进入已接纳快照，重复请求继续使用原快照。
- 原 HTTP/WS 及计划确认的 contextPolicy 实际参与执行：isolated 封存空历史，仍复验成员；smart/explicit 保留当前公共对话，explicit 不因此获得外部记忆召回。未知值拒绝，策略进入快照及请求摘要，恢复/续接保留原快照。省略策略与 smart 保持历史默认幂等语义。此边界按旧 `entry_context_policy.go` 与原前端类型只读核对。
- API 与独立 worker 装配同一个领域读取器；接纳、每次模型输入组装及实际派发前都复验范围、所有者、成员存续、快照摘要和来源。撤回消息或移除成员后，尚未派发的调用不能继续发送历史；已经发送的网络请求无法撤回。
- `context.compact` 生成明确标注的确定性节选，保留长内容的开头和结尾，持久保存投影并原子写入生命周期事件。下一次新建模型调用读取其已接纳范围的有效投影；既有调用意图、原始消息及结果不重写。
- 空、短、重复来源不报告实际缩减，不产生虚假完成事件。`dropped` 是被节选替换的对话或公开结果条目数量；不是被删除的数据库行，也不是 token 数。长期记忆未写入，状态如实为 unavailable/unchanged。
- 后续压缩以当前有效投影为比较基线；追加短消息不会重复统计既有节选，只有新长内容或更短节选确实缩减时才报告新效果。事件字符数比较同一次压缩前后的有效视图。
- 投影只可替换摘要匹配的源条目，读取时再次校验节选内容。压缩与新消息交错时比较当前来源摘要并有限重试。PostgreSQL 消息序号、事件与快照使用同一个事务锁，避免并发消息领取相同序号。
- 协作重命名及成员邀请对父行使用 `FOR NO KEY UPDATE`，仍串行化元数据更新，同时允许子记录外键的 key-share 校验。避免父行锁持有者等待事件锁、事件锁持有者等待父行外键锁的环路。
- 新增迁移 `0096_collaboration_context.sql`；原记录不回填、不修改历史迁移。投影随协作删除级联清理。

## 行为验证

`tests/collaboration-context.test.ts` 在内存和独立 PostgreSQL schema 验证：审批期间压缩、服务重建后继续、实际后续请求缩短、原意图不变、后发消息隔离、重复请求、公开结果继承、跨范围/所有者拒绝、缺少读取器、消息撤回、成员撤权、投影篡改、重复/并发压缩及并发消息。

`tests/production-execution-wiring.test.ts` 经真实注册 Cookie、私有模型目录、持久发布/Skill 夹具和本地 HTTP 模型协议服务，检查 API 请求包含原公共历史；关闭 API、保存投影后，生产独立 worker 读取同一快照引用并发送节选，Skill、私人原生历史、用量和追踪继续正常。审批等待跨重建由上面的领域测试覆盖；没有冒称原页面点击或商业模型联合验收。

原 `context.compact` WebSocket 和计划存储回归改为验证真实长内容缩减；计划 PostgreSQL 测试改用独立 schema，避免共享 TRUNCATE 与新增外键冲突。并发消息测试首跑真实复现 `collaboration_messages_thread_seq` 唯一约束错误，修复序号锁后相关三文件 98 项通过，日志 `/tmp/keeco-context-concurrency1.log`、`/tmp/keeco-context-concurrency2.log`。

生产装配及上下文首轮两文件 17 项通过，日志 `/tmp/keeco-context-production.log`；此前原协议、计划、生产执行与 Document 四文件 18 项通过，日志 `/tmp/keeco-context-integration1.log`。这些执行快照不同且测试有重叠，不累加为独立测试总数。

## 保留边界

- 节选不是 LLM 语义摘要，可能省略中间事实。没有压缩当前 Run 的私有工具 transcript，也没有实现长期记忆召回；既有 Agent Context 仍执行总输入字符预算，不冒称 token 预算。
- 公共来源读取上限为 10,000 条相关事件，超限明确失败；尚未交付分段历史归档及大规模历史检索。旧运行未捕获快照，不追溯改变其输入语义；旧事件缺提示副本时读取原 Run 提示，来源变化会拒绝继续使用旧快照。
- 原页面验收、单 Agent 计划执行选择、完整自助发布、runtime-session、自动化结果导航、历史数据对账和生产切换仍须继续完成。接口台账不因本批测试自动升为 accepted。

尚未提交、发布或切换生产数据。

## 全库检查

首轮完整 `npm run check` 退出 0：lint、TypeScript、后端 272 文件 / 3021 项通过（26 项跳过）、前端 390 文件 / 2984 项通过、完整构建、格式均通过。日志 `/tmp/keeco-context-check.log`。该轮尚未包含随后发现并补齐的 isolated/explicit 入口策略，不能作为最终代码的完整门禁。

策略接线首轮构建暴露 strict optional 参数类型不一致，修复后服务端构建、工具类型检查通过；三个相关文件 37 项通过，日志 `/tmp/keeco-context-policy-tests.log`。随后补 HTTP 隔离及空快照不读取历史的反例，结果见下文。

隔离策略、默认 smart 幂等、原 HTTP/WS、计划确认与独立 worker 的四文件 45 项回归通过（`/tmp/keeco-context-policy-tests3.log`）。期间全库构建遇到共享任务在途 native-build 类型与存储接口尚未齐全，本批未修改该任务代码；采用 `tsc -b packages/collaboration` 构建本批模块后验证。追加实际增量计数反例，三个相关文件 39 项通过（`/tmp/keeco-context-incremental-tests.log`）。这些同样是重叠测试快照。

父行锁回归在独立 schema 中持有事件锁，启动真实重命名或邀请，并通过 `pg_blocking_pids` 等待其确实阻塞，再测试插入子记录所需的父行 key-share。旧锁两例均返回 55P03，日志 `/tmp/keeco-context-lock-before.log`；该失败证明锁不兼容，不依赖随机并发时序或把等待超时当成功。修复后四文件 117 项通过，包括全部上下文、协作、原生审批及原兼容接口，日志 `/tmp/keeco-context-lock-final.log`；工具 TypeScript 复检通过，日志 `/tmp/keeco-context-final-types2.log`。

第二轮完整 `npm run check`：lint、类型、后端 272 文件 / 3031 项通过（26 项跳过）、前端 390 文件 / 2984 项通过、完整构建通过，最终仅格式阶段退出 1，列出同期新增/修改的 `apps/api/src/agent-native-build.ts` 与 `docs/migration/api-coverage.json`。日志 `/tmp/keeco-context-check-final.log`。已机械格式化两文件；不把失败命令改记为成功。这轮测试快照尚未包含后来补的两项父行锁回归，它们由上述 117 项最终复验覆盖。全量数字属于共享工作区快照，不全部归为本批成果。

最终改动文件 lint、全库格式、原前端三个契约基线、台账只读校验及 `git diff --check` 全部通过；日志 `/tmp/keeco-context-final-lint.log`、`/tmp/keeco-context-format-final.log`、`/tmp/keeco-context-frontend-final.log`、`/tmp/keeco-context-ledger-final.log`。台账仍为 536 项（440 partial、95 implemented-unverified、1 explicitly-unsupported、0 accepted），同期 Node 新路由 142 项、2 个未解析调用点、125 个待审核标记。原前端源码无改动。
