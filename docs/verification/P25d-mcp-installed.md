# P25d 标准安装 → 真实 MCP 调用（installed owner）交付

观察基线：2026-09-19 22:00（Asia/Shanghai），round 19。本座位只写
`packages/protocol-mcp/src/**`、新 `apps/api/src/mcp-invoker.ts`、新
`tests/mcp-installed*.test.ts`、新 `tests/fixtures/mcp-installed/**`、本文与候选 SQL
`docs/verification/P25d-mcp-installed-schema.sql`。未运行 `tsc -b`、`npm run check`、
Docker、迁移、提交或发布；未读 `.local/` 与真实配置；未重建 `packages/protocol-mcp/dist`
（现为 13:19 的旧产物，落后于 src，见接线清单）。SDK 精确版本沿用 root 安装的
client/core/server 2.0.0。

## 本域已实现

### 1. 真实 MCP owner（`installed.ts` / `installed-store.ts` / `installed-types.ts`）

- `InstalledMcpOwner implements StandardResourceOwner`，通过 `owners['mcp-server']`
  注入真实 `StandardPluginService`。平台仍是安装状态与 acquisitionKey 的唯一权威；
  owner 只持久绑定 `acquisitionKey → {tenant, installation, packageId, revisionDigest,
controlVersion, component, assets}` 的**去 actor 指纹**（fingerprint），启用者与
  释放者可以是不同操作员。
- 连接配置只从已注册组件映射的 `mcp.json` 资产**真实字节**派生：`ArtifactService.
openReader` 读取、大小/sha256 与 revision 资产记录逐项相等、`$schema` 与组件
  descriptor 摘要相等；不读文件系统路径，不信任请求体。
- 包内声明的 URL/headers/命令**不是批准**：`approve()` 要求授权操作员显式提供
  endpoint（必须等于验证字节中的 URL）、socket 地址（≤16 个 IP 字面量）、工具白名单、
  出站凭据头（仅 Authorization/X-API-Key，无 CR/LF/NUL）。包内 headers 永不转发
  （测试断言 `BUNDLE_SECRET` 从未到达对端）。声明 `stdio`/`sse` 的组件在 `configuration()`
  以 `transport_not_enabled` 明确拒绝，不静默降级。
- 每次 `listTools/call` 与 SDK 每条出站消息之前都重新执行：
  `StandardPluginService.authorizeComponent`（平台 CAS/phase/digest/资产可用性）→
  指纹相等 → 持久绑定仍为 `ready` 且 approval revision 未变 → 策略端口 `authorize`
  （tenant/workspace/subject 全部命中）。激活期只允许 owner 自己的私有目录探针
  （`runId=activation:<id>`），外部调用得到 `activation_only`。
- 释放次序：先持久写 `releasing`（迟到 acquire/resume/调用一律 `binding_revoked`），
  再确认本进程 runtime 实际关闭；只有确认后才落 `released` 墓碑，且墓碑永不复用。
  关闭超时/失败抛 `owner_cleanup_unconfirmed`（携带 cause），行停留在 `releasing`，
  平台记 `release_failed`，`recover` 可重试。非本进程仍标 live 的绑定必须通过
  `remoteRelease` 收到该进程 `closeOwned` 的受信回执，否则拒绝；`suspended` 与非
  `cleanup_unconfirmed` 的 `failed` 行已由其 owner 确认 IO 关闭，可直接落墓碑。
- 进程关闭 `close()`：确认每个 runtime 关闭后持久 `suspended`；新进程
  `resumeSuspended()`（或 `forInvocation` 惰性恢复）重新做完整平台/字节/批准/目录复验后
  才 `ready`。仍被其他进程标 live 的绑定新进程拒绝接管（`owner_unconfirmed`）。

### 2. 对端凭据（SecretsBox）

- 批准头以 `SecretsBox.encrypt` 密封，AAD = canonical([approvalId, tenant, scope
  (tenant/workspace/subjectKind/subjectId), installationId, componentId, packageDigest,
  url, configDigest, revision])。任何一项被改（测试改 URL）都无法解封，SDK 连接内的
  凭据刷新失败以 `credentials_unavailable` 拒绝，未发送任何请求。
- 出站密钥只来自操作员提交并被密封的头；本域不接触 `gateway_api_keys` 或其哈希。
  持久事实（approvals/bindings/intents）与调用结果均不含明文（结果按已知敏感字节脱敏）。
- 撤销 `revokeApproval`：清空密文、revision+1、状态 `revoked`；已绑定会话下一次
  操作即 `connection_not_approved`。激活/重新启用/停用/升级/撤销/重开全部通过平台
  CAS + owner 持久状态机，每个失败路径都落 `failed`（含 `cleanup_unconfirmed`）且
  `readyComponents()` 为空，没有可执行半状态。

### 3. `apps/api/src/mcp-invoker.ts`

- `createMcpPluginExecutor({ owner, pluginKey, version?, description? })` →
  `{ executor, owner, resume(), close() }`，只把 `PluginOperationContext` 的
  `invocation`（核心密封）+ `signal` 交给 owner；模型只控制 `arguments`。
- `operations` 是活投影：当前进程 `ready` 组件（该包、该安装、批准白名单 ∩ 实时目录）；
  释放后立即消失，`PluginExecutionTarget` 以 `plugin_operation_revoked` 拒绝。
  `sideEffect` 恒为 `external-unknown`。
- `mapMcpOutcome`：`succeeded`/`tool-error` 返回观测记录；`refused` 抛
  `mcp_refused:<code>`（失败回执，未发送）；`unknown` 及崩溃遗留 `sent`/`input-required`/
  `intended` 统一返回 `externalEffectUnknown(reason, evidence)`（agent-runtime dist
  已导出），回执 `outcome=external-unknown`、无 `effectReport`，不埋进正常输出。
- 边界错误以结构判定（`name==='McpBoundaryError'` + `code`），不依赖 `instanceof`
  跨模块实例；平台错误映射为 `mcp_platform_<code>`。

### 4. 集成（真实 `StandardPluginService + ArtifactService + SDK 2.0.0 loopback`）

fixture `tests/fixtures/mcp-installed/server.mjs`（`@modelcontextprotocol/server` 2.0.0，
工具 echo/whoami/hang/error/unapproved）与 `helpers.ts`（`createMcpHandler` Streamable
HTTP，真实 `parseAgentPluginPackage → toStandardPackageSupply → importPackage →
install → approve → enable`）。

## 已实际验证

命令（Node 24 PATH，显式文件名）：

```
npx vitest run tests/mcp-runtime.test.ts tests/mcp-lifecycle.test.ts tests/mcp-recovery.test.ts \
  tests/integration/mcp-interop.test.ts tests/mcp-installed.test.ts tests/mcp-installed-invoker.test.ts
→ 6 files, 70 passed, exit 0（50 基线 + 13 + 7）
npx tsc -p packages/protocol-mcp/tsconfig.json --noEmit → exit 0
tsc（/tmp 临时 tsconfig，paths 把 @keeco/protocol-mcp 指向 src，覆盖 mcp-invoker.ts
  与三份新测试/fixture）→ exit 0
eslint（protocol-mcp/src、mcp-invoker.ts、新测试与 fixture）→ exit 0；prettier --check → 通过
```

`tests/mcp-installed.test.ts`（13）：验证字节 + 操作员批准激活、包内凭据不外泄、
readyComponents 投影；URL/地址/头/工具/digest/stdio 各拒绝码，无批准启用失败闭合并
recover→approve→enable 确定收敛；密封凭据 AAD 改动 → `credentials_unavailable`、
无发送、持久事实无明文；`revokeApproval` 栅栏 + 平台 revoke 真实关闭（连接数 0）+
两个 owner 的迟到 acquire 均 `binding_revoked`；激活中 disable 栅栏迟到 acquire、
新 key 重新启用；并发同 key 三路 acquire 共享一次激活、异 owner `owner_unconfirmed`、
活跃时二次 enable `operation_pending`；tenant/subject/workspace/component/controlVersion/
revision/工具白名单/密封 operations 八路隔离与撤权即拒；hang → `unknown`、重放不重发、
不同 attempt 独立；clean shutdown → `suspended` → 新进程 resume 调用成功 → 第三进程
拒绝接管 → disable 无回执 `owner_cleanup_unconfirmed`/`release_failed` → 带
`closeOwned` 回执的 recover 收敛并重新启用；upgrade 释放旧 revision、旧批准对新
digest 失败闭合、重新批准后旧 pin `conflict`；持久 `releasing` 栅栏压过本地完好
runtime；同 attempt 四路并发只有一条 wire 调用、异参 `intent_conflict`；runtime 关闭
挂起 → `owner_cleanup_unconfirmed`、行停 `releasing`、恢复后再释放才 `released`。

`tests/mcp-installed-invoker.test.ts`（7）：真实 `createPluginTarget` 执行：激活前
operations 空/`sideEffect none`，激活后枚举四个批准工具、闭合 schema；`echo` →
`succeeded` 回执（`executionReceiptSchema` 通过）、`error` → 观测 `tool-error`、
`whoami` 回执脱敏无密钥；`hang` → `external-unknown`、无 effectReport、同 attempt 再派
不重发、发送后取消仍 unknown（`cancelRequested=true`）；撤权 `mcp_not_authorized`、
伪造 `installationId` → `reserved_tool_argument`、缺 arguments、越白名单、旧 controlVersion
均失败且对端零调用；平台 revoke 后 operations 空、`plugin_operation_revoked`、连接 0；
`close()` → suspended，新执行器 `resume()` 后调用成功；`registerTrustedPluginExecutor`
注册一次、重复注册抛、缺 owner 拒绝构造；`mapMcpOutcome` 分支表。

## root 独占 PG 验收（本座位只写）

- `tests/mcp-installed-pg.integration.test.ts`（3 用例）：随机 schema
  `p25d_mcpi_<hex>`，应用 `migrations/0012_plugin_platform.sql`、`0014_artifacts.sql`、
  `P25d-install-schema.sql`、`P25d-mcp-schema.sql`、`P25d-mcp-installed-schema.sql`，
  `describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip`
  （与 P25d-mcp 同款守卫），结束 DROP 该 schema。用例：PG 上激活+调用并断言
  approvals/bindings/intents 各 1 行、`current_schema` 为私有 schema、全部事实无明文、
  他 tenant 事务为空；候选 DDL 拒绝空 facts、tenant 不一致、revoked 却保留密文、非法
  state、缺 approvalId、同 acquisitionKey 第二行，以及 store 写循环拒绝行跨 tenant
  并回滚；suspend → 新进程 resume → 第三进程拒绝 → 重放不重发 → 平台 revoke 落墓碑 →
  全新 store 上的新 owner `binding_revoked`，借用 pool 未被关闭。
- **诚实记录**：22:12 我以显式文件名一并运行 MCP 全部八个套件时，`tests/mcp-pg.integration.test.ts`
  与本新 PG 套件都因守卫为文件存在而**实际连到了配置的测试库**（基线 53 里本就含
  mcp-pg 的 3 条 PG 用例）。本套件前两条通过；第三条失败原因是我的测试每个模拟
  进程各自 `generateMasterKey()`，新进程无法解封 → `credentials_unavailable`，已改为
  共享一把 SecretsBox 主密钥（生产为同一配置密钥）。该运行只创建并在 `afterAll`
  DROP 了随机 schema `p25d_mcpi_*`；此后未再运行任一 PG 套件，修正后的第三条**未经
  真实 PG 验证**，请 root 在其窗口运行。
- 候选 SQL `P25d-mcp-installed-schema.sql`：`mcp_installed_tenants`（FOR UPDATE 锁行）、
  `mcp_installed_approvals`、`mcp_installed_bindings`（jsonb facts + 身份/tenant/必需键/
  类型/状态机/密文存在性 CHECK、tenant 索引、`(tenant_id, acquisitionKey)` 唯一、
  `suspended` 部分索引）。root 决定迁移编号；文件存在不代表已应用。

## 双写入者痕迹

21:40–22:00 root 误启的重复写入者改写了 `installed-store.ts`、`installed-types.ts`、
`installed.ts`，并新建了 `mcp-invoker.ts`、`fixtures/mcp-installed/{server.mjs,helpers.ts}`、
`tests/mcp-installed.test.ts`。我逐文件重读磁盘状态后**保留其设计**（去 actor 指纹、
suspend/resume、`readyComponents`、`revokeApproval`、confirmed-closed 与 `remoteRelease`
区分、PG 写循环 tenant 守卫），因为它逐条修掉了 13:13 基线的缺陷且与卡一致；在其之上
我做的改动：`service.ts` 记录 SDK 连接内的凭据刷新失败并以真实原因（如
`credentials_unavailable`）取代 `connect_failed`；`release()` 保留失败 cause；
`publicView` 不再触发 lint；`mcp-invoker.ts` 改为仅类型导入 protocol-mcp、结构判定边界
错误、接受 target 已派发的 `operation` 键并校验其与工具名一致、平台错误映射；
`helpers.ts` 补 `expectedHeadDigest/scopeKind/scopeId`、stdio 配置补 `type`、合法
attemptId、`snapshotOf`；测试修正其 4 条断言不匹配（预先鉴权失败是抛出而非 refused
记录；平台 CAS 先于绑定栅栏；stdio 包需要显式 head digest 与另一 scope）并新增 2 条；
新增 invoker 与 PG 套件、候选 SQL、本文。

## 生产接点与剩余所有权（给 root 的接线清单）

1. **注册签名**（`apps/api/src/plugin-execution.ts` 现有接口，须在
   `createPluginTarget(trustedPluginExecutors)` 之前、插件/服务模块初始化期执行）：

   ```ts
   import { createMcpPluginExecutor } from './mcp-invoker.js';
   import { registerTrustedPluginExecutor } from './plugin-execution.js';

   const mcp = createMcpPluginExecutor({
     owner, // InstalledMcpOwner，同一实例也放进 StandardPluginService owners['mcp-server']
     pluginKey: '<standard packageKey>', // → capability `plugin.<packageKey>`
     version: '1.0.0'
   });
   registerTrustedPluginExecutor(mcp.executor); // 重复 (pluginKey, version) 启动即抛
   // 启动：await mcp.resume();  关闭（effect/dispose）：await mcp.close();
   ```

   一个 executor 服务一个标准 packageKey；每个要暴露给模型的已安装 MCP 包各注册一次。
   `mcp.close()` 即 `owner.close()`，须挂在 owner 的 Cordis effect 上并在
   `StandardPluginService` 之前 dispose。

2. **owner 组装**：`new InstalledMcpOwner({ store: new PgInstalledMcpStore(pool), platform:
standardPluginService, artifacts: artifactService, policy, secrets: SecretsBox(配置主密钥),
intents: new PgMcpIntentStore(pool), limits, activationTimeoutMs, remoteRelease? })`。
   `policy.activationPrincipal` 与 `policy.authorize` 须接现有 identity/workspace 权威；
   缺失时 owner 对一切激活/调用返回 `not_authorized`/`authority_unavailable`，不会放行。
   `remoteRelease` 为多进程部署的受信 owner 路由（对端进程调用 `owner.closeOwned`）；
   单进程可不配，跨进程崩溃遗留将保持 `release_failed` 直到有回执。
3. **dist**：`packages/protocol-mcp/dist` 落后于 src（新增 `readyComponents`、
   `resumeSuspended`、`InstalledMcpReadyComponent` 等）；`apps/api` 类型检查依赖 root
   串行重建该 dist。`mcp-invoker.ts` 对 protocol-mcp 仅类型导入，运行期无 dist 依赖。
4. **PG**：root 窗口运行 `tests/mcp-installed-pg.integration.test.ts` 并决定
   `P25d-mcp-installed-schema.sql` 的迁移编号（依赖 0012/0014 + 两份 P25d 候选）。
5. **stdio**：`configuration()` 对 stdio 组件 `transport_not_enabled`；owner 创建的
   runtime 不注入 `host`。P07 隔离宿主验收后的接点：`InstalledMcpOptions` 增加
   `host: McpProcessHost`，`configuration()` 允许 `type:'stdio'` 并把批准的命令/工作目录
   作为操作员批准项而非包声明；此前不做任何降级。
6. **平台侧观察（非本窗）**：`StandardPluginService.finishRelease/finishEnable` 原样重抛
   owner 的 `McpBoundaryError`（调用方看到 `owner_cleanup_unconfirmed`/
   `connection_not_approved` 而非 `release_failed`/`activation_failed`；测试按现状断言）；
   `PluginExecutionTarget.register` 同版本重复注册静默覆盖（`registerTrustedPluginExecutor`
   已在根注册表层拒绝）；同 packageKey 第二个包需 `expectedHeadDigest`，同 scope 安装
   要求显式 upgrade（测试按现状使用另一 scope）。
7. **未做**：elicitation 决策端口（owner 未注入 `decisions`，对端要求输入将 decline/
   保留 unknown）；批准/撤销的 HTTP 管理面（`approve/revokeApproval` 目前是服务方法）；
   dist 重建；提交。
