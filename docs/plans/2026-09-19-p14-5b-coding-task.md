# P14-5b：Office 16 工具与 Document 权威接入

交给已完成 P14-5a 的 ZCode 原 KeeCo 任务。继续实际编码，Codex 负责架构审查、根依赖与最终装配。P14-5a 的 11 文件 / 97 项、包级构建、定点 lint/format 已由 Codex 独立通过，旧纯算法不重写。

先读 AGENTS、README、architecture、Office baseline review、本卡和 P14-5a 报告。旧仓 `TongminLAIC-AI-Platform/plugins/builtin/tool/keeco-office/` 只读。

## 文件所有权

- 新 `packages/office/src/**`；包 manifest/tsconfig/依赖由 Codex 提供。
- 修复现有 Document 的 `packages/document/src/{memory,pg,store,types}.ts`，保持兼容公开契约；`tests/document*.test.ts` 及本批 `tests/office*.test.ts`、`tests/office/**`。如需 PG 测试可写 `tests/integration/office.test.ts`，但本轮不得运行共享 PG。
- 新 `apps/api/src/office-invoker.ts` 仅薄适配，保持核心包不导入 apps；不改已有 plugin-tools.ts/app.ts/document-host.ts/agent-runtime/model-gateway/identity/plugin-platform/前端。需要其接点时列到报告，交 Codex/E01 协调。
- `docs/verification/P14-5b.md`。不能修改其他报告、根清单/lock/tsconfig、规范 fixtures 或部署文件。P25b 归 Claude。

## 里程碑一：先修 Document 事务与作用域

Codex 纯内存独立复现当前 `InMemoryDocumentStore` 四个真实缺口：

1. 只插入 `doc-extra`，`readDocument(actor, 'doc', 0)` 却返回 `doc-extra`。latest 使用无字段边界的 startsWith。
2. `transact(..., 'key', validDigest, async tx => { await tx.commit(revision1); throw Error(...) })` 拒绝后，revision1 仍可读；没有回滚。commitBatch 在 revision 写入后 proposal 冲突亦有部分提交风险。
3. key 为空的只读 `transact` 可以 `tx.saveProposal`，提案实际入库。PG `PgObserveTransaction` 同样只覆盖 commit，没有覆盖 saveProposal；只读路径把 pool 直接交给它，必须阻止写 SQL。
4. `(tenant='tenant a', user='b')` 与 `(tenant='tenant', user='a b')` 经空格拼接成相同 key；两个 actor 都满足当前 validId。不得擅自缩窄合法 ID 来掩盖，改无歧义编码/结构。

修复整条事务：revision/proposals/receipt/metadata 原子提交、失败全回滚、无脏读、事务内 read-your-writes、不同 scope 不互相覆盖、只读所有变更都拒绝。返回的 Buffer、metadata、receipt response 不得让调用方绕过事务修改仓储；深拷贝或等效所有权。释放过期 per-document 锁条目，不能无界积累。新增正负行为测试并复跑原 Document 测试，先写第一里程碑证据再继续工具实现。PG 用现有事务，不另建 authority；共享 PG 由 Codex 串行跑。

## 里程碑二：16 工具与 PPTX 业务行为

来源以 Go 生产 runtime 为准：`service.go`、`invocation.go`、`review_scope.go`、`generation*.go`、`proposal_merge.go`、`export_version_test.go`、`human_editing_test.go`、`review_scope_test.go`、`generation*_test.go`、`mcpserver/{server,builtin,model_receipt}.go` 和 `runtime/assets/package/native/toolkit.json`。不要以旧 Node service/session 或 MCP 外壳替代生产编排。

必须提供全部 16 个原操作：capabilities、compose、confirm、create、export、generatepage、inspect、listproposals、open、propose、reject、render、startgeneration、transact、undo、updateoutline。按各自原参数/错误/结果语义实现，不能用返回 503 的空分支算完成。第一引擎为已收编 PPTX，其他六种格式保留明确引擎接点并在 capabilities 如实标记尚待 5c；P14 多格式目标不删除。16 工具属于本 5b，P14-5a 报告第 6 节误将工具面归 5c 的表述以 baseline review 和本卡为准。

- DocumentStore 是版本、提案、批准状态、幂等回执的唯一权威。生成 outline/page 状态按旧实现保存在文档/提案权威中，禁止新增 OfficeSession/MemoryOfficeStore/session Map 或第二事务库。
- 复用 `DocumentActor`、`DocumentAttachments`、InvocationScope/Grant 及摘要契约。真实主体来自认证调用上下文，不从工具 arguments 取 tenant/actor/credentials/path/URL/base64。模型参数不能伪造 review selections 或拓宽授权。安装/操作许可通过必需的授权端口检查，缺失拒绝；检查发生在访问文档和重放缓存回执之前。人类调用和模型调用的副作用/审批差异按旧源码保留。
- 提供统一受信调用入口、精确描述/schema/digest 和可供既有 PluginToolInvoker/ExecutionTarget 消费的薄适配。官方 Cordis 插件提供/消费业务服务；不得自建 Context/DI/runtime/监听端口。实现 registry 不等于已经有生产授权，根接线前报告缺口。
- 创建/打开使用授权 attachment bytes；文档 format/sourceName 依内容核实。create/open 重放不重复创建；propose 不改变当前版本；confirm/reject 校验提案 digest/base/状态，保留部分选择/合并及并发冲突语义；transact 原子应用命令；undo 新增历史恢复版本而不删除历史。导出绑定请求的准确版本、授权制品 ID 及幂等意图；失败不能留下虚假成功回执。外部制品与 DB 非同事务时复用稳定 ID 和可恢复步骤，不宣称跨存储原子性。
- startgeneration/updateoutline/generatepage 保留页序、稳定 generationId、已完成页、选择模板、预览与重生成语义，按原测试验证重启后从 Document 恢复。不要用内存计数器或一次性 compose 代替分步生成。
- 审查范围是可信 host 密封事实，逐条指令落在至少一个选定范围；过期版本/digest、跨页/元素、越权导出/创建拒绝。原模型回执需准确关联 document/version/digest/proposal，不伪造协作 version event。

## 宿主预算与关闭

Node worker_threads 可用于可中断纯计算和负载控制，不作为租户安全边界。只执行第一方内核，禁止执行外部插件代码。文档/输出/批准资产合计分别 20 MiB、控制 JSON 1 MiB、最多四个并发计算；队列有界、等待也计入 deadline；单次计算最多 60 秒，服务总窗口参考旧 75 秒。Abort/timeout 必须终止实际 CPU 计算并等待 worker exit，不能只 Promise.race 后放任继续写入。

图片必须是授权 PNG/JPEG，尺寸边长 ≤16384、像素 ≤16000000，且完整解码验证损坏数据（含 PNG IDAT CRC）。Codex 已核对官方 npm 当前 pngjs 7.0.0 / jpeg-js 0.4.4，按精确依赖提供；pngjs 默认 CRC 保持开启，jpeg-js 禁容错并显式内存/像素限额。尺寸预检在像素分配前；额外验证压缩展开预算，不把 worker V8 resourceLimits 当所有 Buffer 的内存上限。解码实现依据其实际公开 API，不自造头验证当完整解码。来源：[pngjs](https://github.com/pngjs/pngjs)、[jpeg-js](https://github.com/jpeg-js/jpeg-js)。

Cordis dispose 停止准入/清空自有队列/中断并等待自有 worker，不关闭借用 Document/PG/制品资源。失败初始化、取消与 dispose 后保留引用调用、重复关闭都要验证。Document 已提交事实不能被资源释放回滚；未提交 worker 结果不能在取消后迟到提交。

## 验证与交付

仅运行 Document/Office 命名测试、本包构建、定点 ESLint/Prettier；不跑 npm check/全仓 Vitest/Docker/真实配置/模型/共享 PG。Node 24.18.0，严格 TS，不用 any/ignore/改根规则绕过。

必须有完整内存端到端 create/open→inspect/render→propose→confirm/reject→transact→undo→export 和分步生成重启测试，使用真实内核字节与 DocumentStore；全部 16 操作均核对结果字段与实际字节/版本，不能仅 snapshot 工具名字。覆盖撤权后幂等重试、digest 冲突、跨主体、审批范围、并发 CAS、事务失败、图片损坏、预算/排队/实际中断、部分初始化及资源关闭。写 PG 集成测试供 Codex 执行；测试模型只用于 fixture，不声称供应商/原页面已验收。

报告给出来源摘要、16 操作逐项矩阵、实际命令/退出码、纯算法/宿主/领域/接线分别状态、PG/原页面/多格式待验收项。工具源码完成后先通知集成人，以便根 manifest reference、app 注册和 E01 调用能力接入。持续实现两里程碑，不停在接口设计。
