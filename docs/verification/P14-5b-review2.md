# P14-5b 第二轮独立审查与接手清单

2026-09-19。依据 `docs/plans/2026-09-19-p14-5b-coding-task.md` 审查当前源码；ZCode 原 writer 已停止。本轮只读业务代码、运行限定内存测试与 `/tmp` 真实内核行为 probe，没有运行 PostgreSQL、全仓 check 或编辑业务实现。**P14-5b 不能验收；Document 内存回归已恢复，但 Office 业务入口、权限、worker 和完整 16 操作仍需继续。**

## 1. 实测证据

仓库根目录：`/Users/zhpeng/workspace/projects/code/company/KeeCo`。所有相对源码路径均相对此根目录。

限定命令（Node 24.18.0）：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node node_modules/vitest/vitest.mjs run tests/document-authority.test.ts tests/document-host.test.ts tests/document-transaction-fixes.test.ts tests/office/office-images.test.ts tests/office/office-service.test.ts tests/office/office-worker.test.ts --testNamePattern '^(?!.*PostgreSQL)'
```

退出码 1。6 文件：**16 失败、46 通过、12 PostgreSQL 跳过**；另有 worker `afterAll` dispose 超时。日志 `/tmp/keeco-p14-5b-review2-memory.log`。

- Document 三文件 37 项通过，12 PG 跳过；上一轮的首次 proposal 写入回归在当前源码中已修复。这次子任务没有运行 PG。根集成人随后提供 `/tmp/keeco-document-pg-1138.log`：Document 当前 49 项全通过，其中包含 12 项 PG；故旧 Document 5 项回归已关闭，不作为本轮 Office 阻断。
- Office service 13 项全部失败，首先卡在 worker 错误导入 `packages/office-kernel/dist/formats.js`；worker 5 项中的 3 项也失败，另外 2 项通过不证明真实取消/排空。
- 图片 7 项通过，其中一项只测试 `deflateSync`，不构成 Office 图片边界证据。

为穿透 worker 的首个错误，另外以 **真实 `pptxEngine`、真实 `InMemoryDocumentStore`、真实 PPTX 字节** 注入 service.compute，做内存 probe。它仅用于定位业务缺陷，不是 worker 验收。源文件 `/tmp/keeco-office-review2-probe.ts`；通过 esbuild 打包为 `/tmp/keeco-office-review2-probe.mjs`；实际执行日志 `/tmp/keeco-office-review2-probe.log`，Node 退出码 0（probe 捕获并打印各项结果）。确认如下：

| Probe                                                   | 实际结果                | 应有行为                                        |
| ------------------------------------------------------- | ----------------------- | ----------------------------------------------- |
| `capabilities {}`                                       | `document_invalid`      | 无文档的能力查询应成功                          |
| `transact applyTheme` 携带 `baseVersion:99` / 错 digest | 在真实 v1 上成功写成 v2 | 按旧主题变更语义校验提供的版本/digest并冲突拒绝 |
| v2 后 `inspect targetVersion:1`                         | 返回 v2 和当前 digest   | 从历史 revision 读取 v1                         |
| `propose setNotes` 后 `confirm` 正确 proposal digest    | `operationInvalid`      | 应执行/合并存储提案对应内容                     |
| v2 后携带真实 v1 scope/grant 做 inspect                 | 成功返回 v2             | 过期密封范围应拒绝                              |
| `startgeneration` 传 JSON object outline                | `invalid_request`       | 旧 RawMessage 对象形状应受理                    |
| 同 outline 双重 JSON 编码为 string                      | 成功建立 v3 generation  | 不能要求外部客户端改成非旧契约的双重编码        |
| `transact` 的 commands 为原生 JSON array                | `operationInvalid`      | 原 `json.RawMessage` 数组契约应保留             |

原 Go 来源只读：`/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform/plugins/builtin/tool/keeco-office/runtime/service.go`，特别是 Arguments 的 RawMessage 字段、主题/replacement 的 base 校验、历史 inspect、partial confirm；以及本 task 指定的 generation/review/export 测试。

## 2. 必须优先修复的阻断项

### R1：worker 真实执行与关闭尚不可用

文件：`packages/office/src/worker-host.ts`（完整路径 `/Users/zhpeng/workspace/projects/code/company/KeeCo/packages/office/src/worker-host.ts`）。

1. `formatsUrl` 从 kernelEntryUrl 解析 `./formats.js`，导向不存在的 office-kernel/dist/formats.js。即便修正路径，worker 中读取的是 `kernel.pptxEngine`，而 office-kernel 未导出此对象；实际 engine 在 Office formats 模块。不能只修一个错误后忽略第二个。
2. inspect/export/render 的调用未传 engine 接口的 host；所有入口应使用同一明确的第一方执行模块，正常计算实测过后再验取消。
3. 正常 message 回调删除 active，却没有结束或复用该 worker；每个请求另起一个线程，成功后残留 worker，四并发限制不能约束存活线程总量。
4. timeout/abort 先 `await worker.terminate()`，然后再注册 `once('exit')`；terminate Promise 已在退出后完成，第二次等 exit 可能永久悬挂。
5. dispose 把 queued starters 拿出后仅 `void start`，没有执行 reject；对 active 只 terminate 不 reject；闲置 workers 又没有 terminate，导致等待永不完成。本轮 afterAll 已超时，但当前模块加载错误阻挡了真实 CPU 超时路径；上述具体生命周期缺陷属于源码证据。
6. 已 abort 的 signal 未在准入检查；正常完成未撤销 abort listener；排队没有自己的 deadline timer；并发/队列/预算配置未限制非法值或超过上限。dispose 重复调用直接返回，也不共享第一次完整 drain Promise。

要求：实际 CPU spin 测试必须执行到 spin 再被终止；排队/活动请求全部得到终态；等待实际 exit；成功请求后不留无界线程；Cordis dispose 停止准入并等待所有自有资源。测试不得用模块加载失败假冒取消成功。

### R2：缺少执行授权与可信调用契约

文件：`packages/office/src/service.ts`、`review-scope.ts`、`tools.ts`、`index.ts`、`apps/api/src/office-invoker.ts`。

- OfficeServiceOptions 没有必需的安装/操作授权端口，没有 installation、trusted InvocationContext、human/model 来源区分、attempt/Run/cancellation 参数。只要有 actor 就能调用；reviews 默认空，空 scope 不受任何许可检查。DocumentActor 的 owner 隔离不是安装/工具授权。
- `validGrant()` 仅校验结构；没有验证 grant 与 scope 一致、签发授权、当前 revision/version/digest、撤权，也未调用已写出的 `scopeMatchesRevision`。本轮过期 grant 接受已实测。
- scoped inspect 返回全 deck；scoped render 只检查某个 scope 有 slideId，不检查请求 slideId 是否同一页；元素命令在提供 elementId 时存在绕开页匹配的源码路径。需以实际文档所属关系解析，不信任模型自行填写范围。
- 授权必须发生在访问 store/附件和回放 receipt 之前；当前 open receipt 重放甚至跳过 attachment.read，撤销附件访问后仍无可执行的重新授权入口。
- office-invoker 返回 `invoke(OfficeInvocation)`，不满足现有 `PluginToolInvoker.invokePluginTool(PluginToolInvocation)`。它丢失 installationId/toolName，scope/grant `as never`，store 缺失时暗建新 InMemoryDocumentStore；不能作生产适配。
- tools 只有名字/description/mutation，没有精确输入输出 schema/digest。`index.ts` 无官方 Cordis 插件或服务注册，OfficeService 本身没有 close/dispose；借用资源与自有 compute host 所有权未落实。

要求：按原 task 与 E01 统一可信端口接入，缺授权明确拒绝；底层直接官方 Cordis，DocumentStore 必需注入且唯一。不要为跑通测试赋予默认授权或默认 memory authority。

### R3：原工具 JSON 契约与事务语义不匹配

文件：`packages/office/src/service.ts`、`arguments.ts`。

- `arguments.ts` 定义了部分校验但 service 根本不调用 parseInvocation，而再次维护一份弱解析器。commands/plan/outline 被要求 string，和旧 Go RawMessage 原生 JSON 值不一致；新 tests 本身也错误地双重编码 commands/plan。
- capabilities 被送入 documentId 空字符串的 store.transact，所以在 runOperation 前失败。
- inspect 验证 targetVersion 范围后仍读取 current，忽略 target、offset 等其余合同字段；render 忽略 theme/commands/preflight，未实现真实 preview。
- service 没有对提供的 baseVersion/baseDigest 做任何实际比较；本轮 applyTheme 在错 base 上提交已复现。应移植旧操作各自的准确 CAS 规则和业务冲突，不凭工具名称猜统一规则。
- propose.metadata.commands 保存数组，confirm 只接受字符串并回退 `[]`，真实内核拒绝空 batch。confirm 也没有部分选择/剩余提案/合并逻辑，accepted* 字段仅被允许却被忽略，proposal.baseVersion 未正确验证或冲突合并，缺少人类审批与模型调用差异。
- commandAssets 只看 commands 顶层 assetId；compose/generatepage plan 的资产未走相同授权解析；confirm 固定 assets:{}，图片提案确认无法重获授权资产。

要求：一个解析入口、原始契约 fixture、逐条结果字段与真实字节断言。confirm 测试必须验证 notes/元素等确实按提案变化，不能只看 status/version。

### R4：预算与取消尚未覆盖整条服务

- service 只有约 1,000,000 字节控制输入限制，没有文档输入、输出、批准资产各 20 MiB 的累计预算；没有服务总 75 秒 deadline，也没有 AbortSignal。图片解码、generation parse/zip/写包仍在 API 主线程同步执行。
- worker.run 的每次局部 timeout 不等于整个 Office 调用预算；排队 + 多次 compute + artifact 发布 + store 锁等待应同用可信调用截止时间。取消后禁止迟到 commit。
- images.ts 真正使用 pngjs CRC 与 jpeg-js strict decode，保留此正向实现；仍需输入总字节/展开上限、jpeg 显式 maxResolutionInMP 对齐 16 MP、恶意 JPEG 标记/多 SOF 与解码后尺寸一致性测试。512 MiB 解码内存上限不代替 aggregate asset/worker预算；不要用单纯 V8 resourceLimits 宣称 Buffer 受控。

### R5：分步生成与版本导出需完成准确语义

- JSON object outline 当前拒绝（实测）。string 路径能保存 generation 到 Document，保留这一正确权威方向。
- generatepage 未核对输入 generationId；updateoutline 未复用 validateOutline，不完整检查页数/模板/状态；没有完整模板选择和重生成验证。
- generation 运行用 `openDocument` 的 host.inflate 恒抛错误，压缩来源 PPTX 的真实恢复/再生成有缺口；多步解析和 apply 仍跑主线程。需要真实压缩 PPTX、重启、替换第一页、重新生成中间页及顺序回归。
- writeGeneration 直接把 JSON 文本放入 XML，含 `</keecoGeneration>` 等用户标题会损坏自有 regex 读取；须正确编码并读取合法 XML/受控数据部分，避免以普通标题破坏恢复。
- export 当前拒绝非当前 targetVersion 与旧 export_version_test 的约束一致，不应擅自增加历史导出成功。需要保留精确版本、当前授权、稳定 publicationId；补外部 artifact 成功后 Document receipt 失败的恢复测试和重试规则。

## 3. 16 操作逐项状态

以下“局部”是直接真实内核 probe/源码状态，**全部真实 worker 服务测试目前仍失败**，不可写“16 操作完成”。

| 操作            | 当前状态与继续工作                                                       |
| --------------- | ------------------------------------------------------------------------ |
| capabilities    | 实测空 documentId 导致失败；补原命令/指南/主题/格式能力合同              |
| compose         | 有分支；原生 JSON plan、资产授权、原子计算/预算未验收                    |
| confirm         | 正确提案实测失败；部分批准/冲突合并/真实内容变化缺失                     |
| create          | 直连真实内核可创建；worker、授权、预算、无效format处理待修               |
| export          | 有稳定 ID 与当前版本约束；授权、准确结果、跨资源失败恢复未验收           |
| generatepage    | 有状态代码；generationId、模板、重生成、页序与重启不完整                 |
| inspect         | 基础当前版局部可用；指定历史版实测返回错误版本，范围泄露                 |
| listproposals   | 有读取队列分支；reviewScopes 未随 propose可靠密封保存，候选展示/范围待验 |
| open            | 有授权附件端口；worker、重试前撤权、来源名称/内容核实及上限待验          |
| propose         | 直连内核可保存候选且不改当前；确认链断裂、范围/资产契约待修              |
| reject          | 有 pending→rejected 分支；许可/主体/版本/digest完整规则待验              |
| render          | 有普通 SVG 分支；scoped页校验和主题/命令preview/preflight未实现          |
| startgeneration | 对象outline实测拒绝，string存档可用；按旧合同修复                        |
| transact        | 真实内容可以改变；原生commands数组失败，主题CAS错base实测仍提交          |
| undo            | 有追加历史恢复分支；真实E2E、权限、请求校验未验收                        |
| updateoutline   | 有存档分支；参数合同、完整校验及已完成页保留未验收                       |

七格式矩阵如实标记只有 PPTX 是正向设计；其余六引擎仍是 P14-5c 未完成项，不能删目标。PPTX 本轮也尚未达到完整业务验收。

## 4. 接手执行与验收顺序

1. 修 R1 worker 核心可用性及关闭；保留真实 spin，并用有 active + queued 的 dispose测试，不只测空 host。
2. 统一 R2 可信调用/授权与 Cordis 所有者（与 E01 协调，不直接改其他 writer 文件）；禁止新的 memory fallback。
3. 修 R3 原合同与完整 propose/confirm/render/inspect 行为，再补 generation、资产预算/取消、export恢复。上述实际 probe 应变成有意义的业务回归。
4. 复跑本报告限定命令，仍必须保留 `--testNamePattern '^(?!.*PostgreSQL)'`。不要让自动发现 `.local/test-database.yaml` 触发共享 PG。所有 PG 运行由根集成人串行安排。
5. 修复 `tests/integration/office.test.ts`：当前 createNodeHost 相对路径指向不存在的 `packages/office-kernel/node-host.js`，compute 对 inspect返回假 slides，测试名写 open/export 但实际上只 create/inspect；固定 key、无 finally池关闭、未隔离fixture。先写真实内核、唯一schema/数据、事务/失败/重启完整检查，再交 root 执行，不能拿当前假 metadata证明PG业务兼容。
6. 补本卡要求的 `docs/verification/P14-5b.md`（审查时不存在），给出逐项实际验收与缺口。根报告全量check/PG/旧页面结果由root提供，不写未跑成功。

本次未改变业务源码、根依赖或前端，也没有停止/重启其他 coder。
