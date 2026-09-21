# E01 H1+R — 可信多轮历史与 external-unknown 回执（第八轮交付）

日期：2026-09-19。所有权：`packages/agent-runtime` 的 service/store/history/target/contracts/index（P07-L 的
`execution/isolated.ts` 与 process/workspace 文件归 Cursor，本轮未触碰）。

规则出处：`docs/plans/2026-09-19-e01-contract.md` 规则 25（H1）与规则 26（R）；目标卡
`docs/plans/2026-09-19-e01-history-goal.md`；ACP 集成卡 `docs/plans/2026-09-19-acp-core-integration.md` §2/§6。

---

## 1. 可用端口（ACP/MCP 接线用，全部已构建进 `@keeco/agent-runtime` 导出）

### 1.1 数据形状（`execution/history.ts`，均从包根导出）

```ts
interface RunHistoryReference {
  readonly runId: string;
  readonly leaseGeneration: number; // >= 1
  readonly driverVersion: number; // >= 0
  readonly transcriptDigest: string; // `sha256:<64hex>`，覆盖 {version, iteration, transcript}
}

interface AcceptedRunHistory {
  readonly references: readonly RunHistoryReference[]; // 有序，旧对话在前；同一 run 至多一次
  readonly digest: string; // 覆盖有序引用全体（幂等摘要输入之一）
  readonly policyVersion: number; // RUN_HISTORY_POLICY_VERSION = 1
}
```

工具函数：`referenceOfRun(run)`（从终态 run 行铸造当前引用钉；无可验 driver state ⇒ null）、
`driverTranscriptDigest(state)`、`referencesDigest(refs)`、`isAcceptedRunHistory(v)`、
`projectCombinedTranscript(runs)`（组合投影，ACP 协议层可直接复用做展示/回放）。

### 1.2 读取器（唯一历史权威入口）

```ts
const reader = createRunHistoryReader(store); // store: RunStore（PG 或内存，同一契约）

await reader.validate({ principal, scope, references }); // → RunHistoryRead<AcceptedRunHistory>
await reader.loadTranscript({ principal, scope, history }); // → RunHistoryRead<DriverTranscriptEntry[]>
await reader.readRunProjection({ principal, scope, reference }); // 单 run 加载/回放读路径
```

`RunHistoryRead<T> = {ok:true, value:T} | {ok:false, reason, message}`；拒因词表
`history_unavailable | history_invalid | history_run_missing | history_scope_mismatch |
history_owner_mismatch | history_not_settled | history_generation_drift | history_version_drift |
history_digest_drift`。三条路径共用同一逐项校验（scope、owner、终态、generation、version、digest）——
校验语义不可分叉。

### 1.3 提交接点（服务器私有；公 wire 不收）

```ts
service.submit(body, {
  principal, // ExecutionPrincipal | null（既有）
  history: { references: [refOlder, refNewer] } // 服务器从自己的会话/轮次事实构造
});
```

- `RunSubmit` wire（`runSubmitSchema`，strictObject）携带 `principal`/`history` ⇒ 400（有测试）。
- 接收时全量校验（1.2 validate）→ 密封 `AcceptedRunHistory` 入 `run.input.history`，其 digest 参与
  `AgentRunService.digest(input, principal, historyDigest)` ⇒ 同 key 异历史 = conflict（有测试）。
- 每轮 create-model-call 重新 `loadTranscript`（对照**当前** ledger 状态）→ 组合转录
  `[...历史投影, ...本轮自有转录]` 进 `context.assemble`（composer 可做预算压缩；本轮 prompt 与累计历史
  分开计量是 composer 的职责边界）。漂移 ⇒ `failRun('history_unavailable')`，绝不空历史成功（有测试）。
- 崩溃窗口：`service.findRunByIdempotencyKey(key)` 精确直达（store `getRunByIdempotency(scope, key)`；
  PG 走唯一索引 `(tenant_id, workspace_id, idempotency_key)`，无列表扫描），调用方核对摘要后收养。

### 1.4 HTTP 拒因映射（`apps/api/src/runs.ts`）

`history_unavailable` ⇒ 503（权威降级可重试）；`history_invalid` ⇒ 400（引用形态错）；
`history_access_denied` / `history_drift` ⇒ 403。拒收永不入账。

### 1.5 R：external-unknown 回执（contracts + stores + service）

- `ExecutionReceipt.outcome` 增 `'external-unknown'`（`executionReceiptSchema` 已放开，有 schema 测试）。
- `applyReceipt`（memory 与 PG 同语义）：attempt ⇒ `external-unknown`、call ⇒ `unknown`（error 缺省
  `{code:'external_unknown'}`）—— 绝不捏造 `failed`。
- 工具轮折叠前检查：轮内任一 tool call `unknown` ⇒ `failRun('unknown_side_effect')`，转录不折叠、
  后续模型调用不创建（模型永不被喂「tool failed，请重试」）。
- settled attempt 重投：同 outcome ⇒ duplicate；异 outcome ⇒ 事件 `attempt.late_receipt_archived` +
  archived(reason `attempt-settled`)，已结算状态不动。F2/F3（stale-generation / rewind 归档）原样保留。
- **执行器侧声明口（MCP 映射目标，`execution/plugin-target.ts`）**：handler 可返回
  `externalEffectUnknown(reason, detail?)`（`@keeco/agent-runtime` 与 `apps/api/src/plugin-execution.ts`
  均导出）——模块私有 symbol 判别，普通 JSON 不可伪造；Record/throw 语义不变。execute 据此发
  `external-unknown` 回执：error `{code:'external_unknown', message:reason}`、detail 落回执 output（仅
  attempt 审计，折叠永不回喂模型）、**无 effectReport**（对完成与否零主张：false=捏造未发生、true=捏造成功）。
  MCP writer 把持久 `outcome.record.state=unknown` 映射到此声明；runtime 不 import MCP。运行时不嗅探成功载荷
  ——普通 Record 返回仍是 handler 的成功声明（测试锁定），未知必须显式声明。

## 2. 测试证据（全部真实执行；Node v24.18.0，vitest fileParallelism=false）

- `tests/execution-history.test.ts`（内存 + PG 双契约，PG 走 `.local/test-database.yaml` 的专用库
  `keeco_test_r09`，loopback，与共享库隔离）：17 例全过 —— 三轮真实 AgentRunService + 记录型模型
  （角色/toolCalls/toolCallId 逐字、非递归、无重复、跨 run 冲突 id 仅派生视图加 `runId::` 前缀且配对不破、
  源 ledger 行不改写、重启后同读取器读回同一投影）；同 key 异历史 conflict；跨主体/无主 run 拒收且零入账；
  generation/version/digest/未终态/缺 run 漂移拒收；无读取器 fail-closed；崩溃窗口种子 run 在历史漂移后
  恢复 ⇒ `history_unavailable` 失败且模型零调用；精确幂等查询；readRunProjection 同 owner 门。
- `tests/external-unknown-receipts.test.ts`（内存 + PG 双契约）：11 例全过 —— external-unknown 回执落
  attempt/call/run 三层诚实状态且无重试提示；unknown call 零再领取零恢复重排（attemptCount 不增）；同回执
  重投 duplicate、异 outcome 迟到回执归档为事实（事件 + 状态不动）；rewind 作废分支的迟到回执按 F2/F3 归档
  且后到 success 不复活；恢复路径 unknown 分类不变；wire schema 接受新 outcome。
- 回归适配：`tests/agent-runtime.test.ts` 幂等收据用例按新语义保持原意升级（同 outcome 仍 duplicate；
  异 outcome 迟到 ⇒ 归档且 call 状态不动 —— 原断言「settled 不被推进」的意图保留并强化）。
- **plugin-target 判别分支**：`tests/execution-binding-authority.test.ts` 新增 round-8 组 3 例 —— 直接
  execute 的声明 ⇒ external-unknown 回执（error/output/无 effectReport，且回执过 `executionReceiptSchema`）；
  普通 Record 返回不被嗅探（仍 succeeded，锁定「未知必须显式声明」）；真实 dispatch 环路端到端：声明 ⇒
  handler 恰跑一次、call `unknown`（error `external_unknown`）、run `unknown_side_effect`、模型恰一次调用
  （第二轮脚本响应永不消费）。该文件 69/69。
- 回归绿：agent-runtime 80/80（30+50）、execution-history 17/17、external-unknown 11/11（内存+PG 计）、
  api-runs-scope 5/5、binding/collaboration 四套 97/97、第七轮基线五套 109/109
  （authority 69 / skill-instruction-bytes 21 / artifact-byte-reader 7 / dispatch-model-client 4 /
  model-bound-client 8）。
- 构建：`tsc -b packages/contracts packages/agent-runtime` exit 0；全仓 `tsc -b` 仅余已知外来错误
  `apps/api/src/office-invoker.ts(35,9)`（Cursor 所有权，非本轮引入）。prettier/eslint 触碰文件全过。

## 3. PG 测试用例（root 串行执行清单）

已在本机 loopback 专用库验证过一轮；root 串行重放请按序（每个文件自会 TRUNCATE 专用库表，
**不会**触碰共享库）：

```bash
npx vitest run tests/execution-history.test.ts tests/external-unknown-receipts.test.ts
npx vitest run tests/agent-runtime.test.ts tests/agent-runtime-service.test.ts
```

关注点：PG 契约套里「崩溃窗口 + 历史漂移 ⇒ history_unavailable」「同 key 异历史 conflict」两例最重——
它们证明 jsonb 内 principal/history 的往返与幂等索引行为在真实 PG 上与内存一致。

## 4. 诚实缺口（不制造成功替身）

1. **P01c 服务主体未落地**：`ExecutionPrincipal.subject.kind` 目前实际只有 `user`；服务账户（ACP/MCP
   后台续话）铸造 principal 的路径未交付 —— 引用校验对 service 主体的行为已由契约覆盖（kind+id 全等），
   但生产上还没有铸造者。
2. **生产接线**：`AgentRunServiceOptions.history` 在 `apps/api` 组装处**尚未传入**（本轮交付端口与语义，
   ACP 集成卡 §2 的接线点在 P05/P07 的会话层——那里归 Cursor/后续轮）。在传入之前，API 提交带
   history 引用会得到 `history_unavailable` 503（fail-closed，不是静默空历史）。
3. **collaboration 映射**：内层 `history_unavailable` 失败在 outer 映射里落入 `internal_error`
   （fail-closed 不重试）。是否升为可重试子集由 ACP 集成决定，本轮不改协作语义。
4. **预算分离计量**：`passthroughAgentContextComposer` 不压缩；「本轮 prompt vs 累计历史」的分开计量
   属 composer 插件（agent-context 域）职责，本轮未实现压缩策略 —— 组合转录把两者一并交给 composer，
   边界已留好。
5. **MCP/Office 执行器尚未注册**：`externalEffectUnknown` 声明口已交付并有行为证明（测试用 harness
   执行器），但生产注册表 `trustedPluginExecutors` 仍为空 —— 把持久 `outcome.record.state=unknown` 映射到
   该声明的真实 MCP 适配器随 Office/MCP 注册（packages/office，另行交付）落地。runtime 侧无需再改。

## 第九轮增补（2026-09-19）：policy v2 与生产接线 — 已完成

### 语义变更（`packages/agent-runtime/src/execution/history.ts`）

- `RUN_HISTORY_POLICY_VERSION` **1 → 2**：无工具轮的最终答复（`driverState.finalOutput`，phase 'done' 且
  非空，防与手写末项重复）经新 `projectRunTranscript(state)` 进入组合投影 —— 多轮模型上下文从此包含前几轮
  的 assistant 终答（此前只在 `run.output`，模型看不见）；`driverTranscriptDigest` 改为覆盖该投影（只改
  finalOutput 的迟到写入 ⇒ `history_digest_drift`）；`loadTranscript` 要求 policyVersion **精确等于**当前值
  —— v1 验收历史 ⇒ `history_invalid`，绝不重释（本轮接线前无任何 v1 验收历史被持久化，无迁移需求）。
  ledger 原始行永不改写（派生条目仅存在于投影）。

### 测试证据（20:54–20:57 实跑，PG 过滤）

- `tests/execution-history.test.ts` 改为源树导入（dist 由 root 串行重建）：12 过 / 11 PG-skip。既有三轮
  用例按 v2 投影更新（round-2 首个模型调用 5 项含派生 assistant 'round one done'；round-3 视图 9 项、
  view[3]/view[7] 为各轮终答；readRunProjection 4 项）。新增 3 例：无工具轮终答成为下一轮 assistant 上下文
  （[user, assistant('the answer is forty-two'), user]）；finalOutput 篡改 ⇒ `history_digest_drift`（探针钉
  后写版本 + 前写摘要，使版本/代检查通过而仅摘要可拒）；policy v1 ⇒ `history_invalid`。
- 回归：binding-authority 69/69；machine-principal（新）13/13；agent-runtime 双套 + external-unknown
  50 过 | 41 skip；api-runs 族 13/13。`tsc -p packages/agent-runtime` exit 0。

### 接线状态更新（关闭下方缺口 2）

- `apps/api/src/app.ts` 已组装 `history: createRunHistoryReader(runStore)` —— 带已验证 history 引用的
  提交不再 `history_unavailable` 503。第八轮缺口 2 就此关闭；缺口 1（服务主体铸造者）由第九轮 C3 mint
  函数交付（见 `docs/verification/E01.md` 第九轮节与 `docs/plans/2026-09-19-e01-contract.md` 规则 27）。
- PG 孪生 11 例（本轮 skip）待 root 在 dist 重建后串行重放。

---

## 第二十轮修复：测试类型适配（110 项 tsc 错误清零，2026-09-19 23:35 卡）

范围：仅本卡列出的 17 个测试文件 + 本文件。未改任何 src；未跑 `npm run check` / 全仓 `tsc -b` / Docker /
真实 PG（54 项 PG-gated skip，待 root 串行重放）。

### 源代码证据（修复形态，按根因分组）

1. **submit 判别联合（62 处 TS2339 `Property 'run'`）**：`submit` 返回
   `{outcome:'created'|'duplicate'|'conflict'; run} | {outcome:'refused'; reason; message}`。
   六个文件（agent-runtime-service 35、execution-history 12、cli-runs 6、context-composition 4、
   imports 3、model-adapters 2）各加文件级 `runOf` 收窄辅助：refused ⇒ 抛 `submission refused:
<reason> (<message>)`（原本就是失败路径，报错更早更准）；其余三分支返回 `run`，断言零删除。
   既有行内收窄（`outcome === 'duplicate' && …run.id`、driveThreeRounds 的 `outcome !== 'created'`
   throw）保持原样未动。
2. **SubmitRunInput 新必填 `binding`（8 处 TS2345）**：agent-runtime-service 2（W1/W2 crash-window
   种子）、agent-runtime 5（seedRun + 幂等/冲突四连）、api-runs-scope 1（seedRun）——一律在 budget 后补
   `binding: null`，保持 legacy-row 种子语义。
3. **ExecutionBinding 构建器新必填 `compilerVersion` + readonly 冲突（execution-binding 16 处）**：
   `bindingInput` 改为 spread 构建可变、放宽的别名（深拷贝用例构造后原地篡改；对象展开丢 readonly 修饰）
   并补 `compilerVersion: 'execution-binding-compiler/v1'`；篡改行经 spread 重建（readonly 行不能原地带
   `tampered.principal.subject.id = …`）。另：`ExecutionReceipt` 已迁至 `@keeco/contracts`
   （execution-binding + external-unknown-receipts 2 处 TS2305 改导入源）。
4. **全线 ExecutionCommand（execution-binding-authority 10 处 TS2345）**：plugin-target 只读
   `attemptId`/`leaseGeneration`/`input`/`capabilityId`，新增 `wireProbeCommand` 辅助供给惰性占位
   ledger 字段（callId/idempotencyKey/deadlineMs=60_000/authorization/target），7 个 execute 点位改走
   该辅助。
5. **exactOptionalPropertyTypes（4 处）**：本地 harness 参数类型加 `| undefined`
   （makeAuthority×3 属性、两个 fixture、operationEnumOf）；skill-instruction-bytes `assets` 改
   `(honest.assets ?? []).map(...)`、gatedPlane 行为参数改 `ConstructorParameters<typeof
CountingByteStore>[1]`（运行时本就支持 failClose）；execution-history makeService 的
   `history: null` 改为**条件展开省键**（服务选项是 optional 非 nullable，null 必须省略键而非赋值）。
6. **单点**：InvocationContext 新必填 `tool` ⇒ dispatch-model-client 补 `tool: null`（round-6 语义：
   模型调用不封工具事实）；artifacts 故障库补 `findLiveByDigest` 显式委托——根因是 TS 展开 class
   instance **不贡献原型方法**（`{...inner}` 从未有该方法类型，同时是潜在运行时洞）；readonly targets
   改 `[...deps.targets]`；'unknown-plain' 补进 executor 参数联合；tags `usageByLabels()` 去参；
   model-catalog-legacy-import 补 `implicitCacheHitPricePer1k: null`；artifact-byte-reader 的
   `fs.close` 断言签名改 `(...args: unknown[]) => unknown`。

### 测试证据（23:53–23:57 实跑，Node 24 固定 PATH，PG 过滤）

- 类型清零：`npx tsc -p tsconfig.tools.json --noEmit 2>&1 | grep -E 'tests/(17 个文件名)\.test\.ts'`
  ⇒ 无匹配（grep exit 1）。分文件计数（卡分派 → 清零）：agent-runtime-service 37→0；execution-binding
  16→0；execution-binding-authority 15→0；execution-history 13→0；cli-runs 6→0；agent-runtime 5→0；
  context-composition 4→0；imports 3→0；skill-instruction-bytes 2→0；model-adapters 2→0；
  artifacts / artifact-byte-reader / api-runs-scope / external-unknown-receipts /
  dispatch-model-client / model-catalog-legacy-import / tags 各 1→0。合计 110→0。
- 行为回归：`npx vitest run --testNamePattern '^(?!.*PostgreSQL)' <17 文件>` ⇒ exit 0，
  **17 files / 297 passed | 54 skipped（351）**。skip 全为 PG-gated 用例（root 串行重放），
  非“静默通过”。
- 格式：`npx prettier --check <17 文件>` ⇒ exit 0，全部通过。

### src 类型疑点与给 root 的接线清单

- src 自洽，无需要改 src 才能自洽的项；接线清单为空。
- 与卡描述的差异（仅记录，不构成改动）：卡称 “principal 新增 `authenticatedBy`”，但 src 的 principal
  形状无该字段，本轮 110 项错误中也没有任何 `authenticatedBy` 相关项——真实差异面即上述六类根因。
- 范围外观察（给 root，非本轮配额）：全量 `tsc -p tsconfig.tools.json --noEmit` 现仅余
  **1** 项错误——`packages/protocol-mcp/src/plugin.ts(15,5): error TS2717`（同名属性
  `mcpRuntime: McpRuntimeService` 重复声明，两处类型同名不同源，疑似重复导入/别名分叉）。src 归 root
  所有，本轮未触碰。

### 未完成项

- PG 孪生 54 项 skip 待 root 串行重放（本轮按规不打共享库）。
- 整卡未勾选；`tests/office/*` 的类型错误属其他卡，未触碰。
