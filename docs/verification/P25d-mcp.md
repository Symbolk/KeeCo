# P25d MCP Client 运行层交付

观察基线：2026-09-19 12:51（Asia/Shanghai）。本轮只写 MCP 包源码、本卡测试与
first-party fixture、本文和候选 SQL；未执行 PostgreSQL、全仓 check、迁移、提交或发布。
SDK 精确版本由 root 安装：client/core 2.0.0，测试对端 server 2.0.0。

## 本域已实现

- `packages/protocol-mcp/src/plugin.ts`：官方 Cordis Service 和 plugin；借用业务端口，
  effect 返回实际 close Promise。没有创建 Context、第二 Cordis 内核或关闭借用 pool。
- `service.ts`：可运行的 `McpClientRuntime.listTools(invocation, connectionId)` 和
  `call({invocation, connectionId, toolName, arguments, signal, onProgress})`；真实 SDK
  Client + 手工 MRTR。默认 pin **2026-07-28**，兼容版本必须显式 **2025-11-25**。
  每次操作建立新连接，不保留会跨撤权存活的工具缓存，不依赖自动 stdio 探测或重试。
- `transport.ts`：stdio 只消费批准宿主返回的管道；HTTP 使用官方 Streamable HTTP
  transport 和本域 fetch，DNS 解析结果必须全部在批准地址中，并固定实际 socket 地址。
  拒绝 redirect/origin/path 变更，私有地址需要批准，TLS 保留原 hostname 校验。
- 连接、列表、调用、每轮续调、重放均重新调用权限端口；连接 revision/安装 pin
  不一致拒绝。能力 ID 为 connectionId+原工具名的规范 JSON SHA-256，工具名不改写。
  真实 JSON Schema 校验输入；有输出 schema 的成功结果必须提供符合 schema 的结构结果。
- 内存/PG intent：scope（tenant/workspace/subject kind+id）+connection+run/call/attempt/
  generation 唯一；请求摘要冲突拒绝；CAS 领取只允许一个调用方发送。每条 tools/call
  的 JSON-RPC ID 在发送前关联进持久事实，续轮单独 CAS。发送后的不确定失败保留 unknown，
  不把取消请求当已取消副作用，不根据 annotations 重试。
- `sendAttempts` 表示领取次数，`wireRequestIds` 表示发送前登记的请求 ID；二者不是对端
  已执行的证明。崩溃遗留 sent/input-required 的重放返回保守 unknown 观察，不重新发送，
  也不覆盖仍活跃原调用方的持久终态；确定 unknown 会落盘。
- scope-aware 凭据 resolver：HTTP 每请求重取；stdio 显式 environment 交给宿主，
  不继承环境。允许的凭据头仅 Authorization/X-API-Key；OAuth issuer/resource/clientId
  与批准连接相等；本层无跨主体缓存、隐式 OAuth flow 或自动提升 scope。
  错误为固定分类，结果和进度按已知敏感字节递归脱敏（含对象键）；含凭据的目录拒绝。
- 新版 input_required/requestState/inputResponses：原 attempt + 当前主体、轮数、nonce、
  schema enum 复验；审批返回后再次授权，迟到/取消/撤权不继续。无决策端口不公告
  elicitation，非协商对端要求输入会失败保留 unknown；有端口时支持表单。
  legacy stdio reverse elicitation 经过同一 scoped decision port；不公告 sampling/roots/url。
- 并发、排队、连接、页数、工具数、消息字节、单行/跨块帧、总 HTTP 响应、输入轮数和
  请求数、进度均设上限。同步进度消费失败/超限关闭连接，结果不能随后标成功。
  停准入、拒绝排队、abort IO 后等待实际 child/管道、连接、正在落盘的调用；清理失败可见。

## 已实际验证

作者运行 Node v24.18.0；四个 memory/loopback 测试文件共 **50/50** 通过：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH npx vitest run \
  tests/mcp-runtime.test.ts tests/mcp-lifecycle.test.ts \
  tests/mcp-recovery.test.ts tests/integration/mcp-interop.test.ts
```

- 官方 SDK HTTP/真实受信 child stdio × modern/legacy 四组合；modern 第一个请求是
  server/discover，legacy 是 initialize；HTTP 版本头和 modern 每请求 meta 实际断言，
  持久 JSON-RPC ID 与 wire 对应。modern pin 遇 legacy-only child 拒绝且不发 initialize；
  每操作仅一个宿主 child，没有 SDK 另起探测进程。
- 当前标准 structuredContent 标量和数组可用；旧版本 fixture 按其对象语义输出，
  未把旧版 object-only 限制强加给新版。
- 官方现代 HTTP 对端实测拒绝 header/body 版本冲突和畸形 envelope。这证明本包生成的
  正常 wire 可用及官方对端的拒绝边界；不将它冒称为本包提供了 MCP Server 功能。
- 八个独立 runtime 共用 store 只有一条 tools/call；跨主体种类/主体/tenant/workspace
  隔离；异参冲突、升级 revision 冲突、撤权重放、迟到 generation、未知超时不重发。
- MRTR accept、无端口、错误 nonce、非法 enum、迟到取消、撤权；legacy stdio 真实审批；
  五条 SSE 进度顺序完整，超限保留 unknown。工具名、schema、tool-error、凭据脱敏、
  OAuth binding/private 网络拒绝、分页环/页限/重复名和工具数上限。
- 超长已换行和跨块 stdio 帧、stdout 污染、HTTP 帧/redirect/origin 边界；初始化失败
  后 child 实际退出；延迟 owner cleanup 时 close 保持未完成；Cordis dispose 等待
  unknown 持久写入并拒绝排队；清理失败可观察。

日志：`/tmp/p25d-runtime.log`；包级构建 `/tmp/p25d-tsc.log`；本域测试严格类型检查
`/tmp/p25d-tools-tsc.log`（临时 tsconfig 仅列 MCP 测试）；定向 lint
`/tmp/p25d-eslint.log`；格式日志 `/tmp/p25d-prettier.log`。日志不是持久验收替代品，
可用上述命令和源码测试复现。此处没有独立第三方 MCP 产品对端的互操作结论。

## 独立 preflight 复验与修复

root 的实测发现初版首次 authority 等待位于 timeout 创建前，close 会被挂住。本轮已修复：
总期限在排队前创建，authority/credentials/decisions 都收到同一 signal，并可取消等待；
取消的纯读取不得触发后续发送。store 持久写入不以 race 丢弃，仍需确认落盘。
已重跑 root 原脚本 `/tmp/keeco-mcp-preflight-root.mjs`，日志
`/tmp/p25d-preflight-fixed.log`：authority 和 credentials 在 gate release 前均已
callDone=true、closeDone=true；credential 分支在真正进入 resolver 后另有专项回归。

宿主 open 被取消后，仍附着 late-owned cleanup；迟到 child 必须 close 并确认 exited。
新增独立 closeTimeoutMs（默认 30 秒）仅作失败期限：未确认资源释放时 close 拒绝为
cleanup_unconfirmed，后台晚到资源清理仍受监督，不把超时当成功清理。权限/凭据端口是
非 owning 读取，实际实现必须响应 signal；P07-L 拥有进程启动与树回收责任。

新增 8 个实际回归覆盖首次权限 deadline、close 中断 authority、凭据已入 gate 的取消、
排队取消、晚到真实 child 清理、close 超时失败后仍清理迟到 child、进度 consumer 与真实
host cleanup 同时失败不产生 unhandled rejection、stdio SDK 取消通知与实际 child 退出。
该清理失败回归还发现原 transport 在 owner.close 拒绝时未触发协议 onclose，使 SDK
pending request 悬挂；现协议 onclose 会终结请求，但资源 close Promise 仍拒绝，二者不混同。

## root 独占 PG 验收

`tests/mcp-pg.integration.test.ts` 已编写，作者未执行。只在明确
`.local/test-database.yaml` 存在时启用，创建随机 `p25d_mcp_<hex>` schema，直接应用
`docs/verification/P25d-mcp-schema.sql`，用带该 search_path 的借用 pool；结束只删除自己
schema。没有 public/global schema、TRUNCATE 或全库迁移。包含八实例单 wire、持久恢复、
scope 隔离、候选约束拒绝坏 facts 和 runtime.close 不关闭 borrowed pool。

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH npx vitest run \
  tests/mcp-pg.integration.test.ts
```

本轮不声称 PG 已通过。候选表须由正式迁移 owner 审核接入，本文不是生产迁移授权。

## 生产接点与剩余所有权

1. **安装/连接 authority（plugin-platform + root composition）**：实现 `McpAuthority`
   （`types.ts`）。`authorize` 必须据可信 InvocationContext 复验当前主体、run attempt/
   generation、release、安装 controlVersion/packageDigest、operation grant，返回当前
   ApprovedMcpConnection。字段 id/revision/installationId/credentialRef/profile/transport
   来自批准安装，不可把导入的 MCP server hint、URL、命令或 annotations 当批准。
   P25d-format 的 hints 只形成待审批连接候选，不能直接触发本包 host/open。
2. **凭据 owner**：实现 `McpCredentials.resolve({invocation,connection})`，从现有权威
   取批准 credentialRef；缓存键必须涵盖 scope、连接 revision 和 OAuth binding。
   本包消费已授权凭据，不替代 OAuth 注册、交互授权、scope 提升、刷新和吊销服务。
   这部分生产流程尚未接线，不得默认用户或直接读环境补齐。
3. **P07-L host**：实现 `McpProcessHost.open({invocation,connection,environment,signal})`。
   在批准的 OS 隔离策略中启动 executableId，显式环境 allowlist，不继承 process.env；
   返回 stdin/stdout/stderr、exited 和 close。close 必须主动中止并确认整个拥有的进程树
   和所有管道，且失败拒绝；宿主启动必须响应 signal。fixture 的直接第一方 child
   只证明 transport/清理时序，不证明不可信插件的租户隔离。
4. **E01 R receipt**：`packages/agent-runtime/src/execution/plugin-target.ts` 的
   PluginOperation.handler 当前返回 Record，execute 将返回映射成功、throw 映射失败/
   canceled；不能直接把 MCP unknown 返回该接口。必须沿
   `docs/plans/2026-09-19-acp-core-integration.md` 的 R 扩展结果判别，保留 unknown。
   映射规则：succeeded→成功；tool-error→已观测工具错误；refused→发送前拒绝；
   unknown/sent/input-required 的恢复观察→不确定，不自动重发。
   不修改核心文件、不伪造成功/取消以绕过该缺口。
5. **具体 tool 接线**：平台选择批准 connection 后调用 listTools，原名与 capabilityId
   作为稳定操作投影，inputSchema/description 供模型；side effect 缺省 external-unknown。
   PluginOperationContext 的 invocation 和 signal 原样调用本包 call，connectionId 与
   toolName 从批准注册映射读取，不从模型参数解出；模型参数仅传 arguments。
   将本包 intent ID/JSON-RPC ID 作为协议关联，Run/attempt 仍归现有核心账本。
   在 R owner 释放前可准备 registry/authority 测试和批准映射，不能提交会误判终态的 adapter。
6. **组合根**：在上述端口实现后通过 defineMcpRuntimePlugin 注入 Cordis，组合根持有 Context
   和 pool 生命周期。此窗口未改 API/CLI bootstrap，未声称 UI 已具备 MCP 工具业务能力。

本域具备可执行的 MCP Client 与受控真实传输，生产安装/权限/凭据/隔离宿主/核心 receipt
仍需上述 owner 合入；不据 50 个本域测试宣布整体 P25d 或平台标准协议能力全部完成。
