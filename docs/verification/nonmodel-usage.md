# 非模型调用计量：交付核对（第十九轮接管）

日期：2026-09-19 21:50。目标卡 `docs/plans/2026-09-19-nonmodel-usage-goal.md`。前任 writer（Codex office_review）于 13:12 中断且无报告；本轮接管先确认真实状态再补齐。写窗限于 `packages/usage/src/**`、`packages/websearch/src/usage.ts`、`tests/nonmodel-usage*.test.ts`、`tests/integration/nonmodel-usage.test.ts`、本文与 `nonmodel-usage-schema.sql`。未改 WebSearch service/network/auth、model-gateway、`app.ts`、根 metadata、迁移编号或前端；未提交发布。

## 接管时的真实状态（21:39）

| 命令                                                                                                                       | 结果                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `npx tsc -p packages/usage/tsconfig.json --noEmit`（另用 `--tsBuildInfoFile /tmp/...` 强制全量）                           | 退出 0，零错误。P01c 所指的 `packages/usage` WIP 阻塞已不存在                                                   |
| `npx vitest run tests/nonmodel-usage.test.ts tests/nonmodel-usage-websearch.test.ts --testNamePattern '^(?!.*PostgreSQL)'` | 2 文件通过，32 passed / 1 skipped（被跳过的是一条标题含 "PostgreSQL" 的 memory 用例，被名称过滤误排除，已改名） |
| `docs/verification/nonmodel-usage.md`                                                                                      | 不存在                                                                                                          |

前任已落盘：`nonmodel.ts`（事件形状、归一化、指纹、查询/游标、`NonModelUsageMeter`）、`nonmodel-memory.ts`、`nonmodel-pg.ts`、`websearch/src/usage.ts` 适配器、两套 memory 测试、PG 集成测试与候选 SQL。`packages/usage/dist` 与 src 时间戳一致，测试通过 workspace 符号链接消费 dist。

## 本轮实现

- `packages/usage/src/nonmodel.ts`（保留）：`NonModelUsageEvent { kind:'nonmodel', id, tenantId, requestId, subject:{kind:'user'|'service', id}, service, action, status, errorCode, requestCount, receivedBytes, sentBytes: number|null, occurredAt }`。归一化拒绝未知键（含 `modelId`/`costMicros`/`trusted`）、非法 token/时间戳/非安全整数/代理项字符；`sentBytes: null` 表示未测量，不等于 0。指纹 = 归一化 JSON 的 SHA-256；`(tenantId,id)` 与 `(tenantId,service,requestId)` 双重身份，任一命中且指纹不同即 `identity_conflict`。总计 `billable: false`，byStatus/bytes 用 BigInt 字符串，不进入模型成本聚合。
- `NonModelUsageMeter.record`：先写账本；基础设施失败（非 `NonModelUsageError` 或 `unavailable`）转同一权威的 typed outbox `accept` 成 pending；outbox 也失败则抛 `unavailable`，不伪装成功。`invalid_event`/`identity_conflict`/`capacity_exceeded` 直接透出。
- `nonmodel-memory.ts` / `nonmodel-pg.ts`（保留）：一行既是事实又是 pending 状态（`recorded_at IS NULL`）。pending 上限 10000；`claimDue` 带 lease token 围栏，`markDelivered` 不能凭回执把 pending 变 recorded（只有主写入能转换）；PG 用固定 advisory xact lock 串行双身份检查，事务失败回滚无幻影行。`InMemoryUsageStore`/`PgUsageStore` 分别继承两者，因此模型账本实例同时暴露 `recordNonModel/listNonModel/totalsNonModel/nonModelOutbox()`。
- **新增** `packages/usage/src/nonmodel-metering.ts`：`NonModelUsageLedger`（= `NonModelUsageStore & { nonModelOutbox() }`）与 `NonModelUsageMetering(ledger, flusherOptions?, now?)`：一个装配单元持有 `meter`（领域适配器写入口）与 `flusher`（`UsageOutboxFlusher<NonModelUsageEvent>`，replay 走 `ledger.recordNonModel`），`start(intervalMs?)`/`close()`/`pendingCount()`。借用 pool，不结束 pool；`close` 等待在途 replay。非账本对象（缺 `nonModelOutbox`）构造即拒绝。`index.ts` 导出二者。
- **更新** `packages/websearch/src/usage.ts`：消费 WebSearch writer 21:42 后的当前公开端口 `UsagePort.record({ id, tenantId, subject, action, success, status, errorCode, requestCount, bytes, sentBytes, durationMs, at })`。映射 `receivedBytes ← bytes`、`sentBytes ← sentBytes`（实测 socket 写入字节，缺失时由归一化拒绝而非补 0）、`requestId ← id`、`service:'websearch'`。拒绝 `success` 与 `status` 不一致、`refused` 却声称 `requestCount > 0`、缺 status/errorCode/requestCount 的旧事实。`durationMs` 是观测量不是计量量，不持久化、不参与身份。未改 websearch `index.ts`（导出行由 WebSearch writer 保留，现有 `export { createWebSearchUsageAdapter } from './usage.js'` 已在）。
- `tests/nonmodel-usage.test.ts`（29）：新增“装配单元”两例（账本故障期间 pending admission → 定时 replay → `close` 等待实际在途写入 → 重投报 duplicate/recorded；同一身份权威下适配路径与 replay 共享冲突判定；非账本/非法 flusher 边界拒绝）。
- `tests/nonmodel-usage-websearch.test.ts`（7）：真实 `WebSearchService` + 回环 provider fixture。新增“账本不可用时经 metering 单元 durable admission 后仍发布真实结果，随后 replay 入账”。按当前端口断言 `sentBytes > 0`（任何已连接请求）、`refused` 为 `sentBytes: 0`、`sentBytes` 变化触发 `identity_conflict`、`durationMs` 变化不触发冲突、缺 `sentBytes` 拒绝。
- `tests/integration/nonmodel-usage.test.ts`（7，PG）：改为仓库惯例的 `describePg = existsSync(resolve('.local/test-database.yaml')) ? describe : describe.skip`；路径统一 `resolve()`；WebSearch PG 用例改用 `NonModelUsageMetering(ledger)` 的根装配形状，并断言 `pendingCount()===0`、模型 `list()` 为空、`sentBytes > 0`。
- `docs/verification/nonmodel-usage-schema.sql`（保留）：候选 DDL 已兼容 `sentBytes` 为 `null` 或非负安全整数。

## 已执行验证（21:45–21:50，`PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH`，仓库根目录）

| 命令                                                                                                                                                                               | 结果                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npx tsc -p packages/usage/tsconfig.json --noEmit`                                                                                                                                 | 退出 0                                                                                                                                                                                                 |
| `npx tsc -p packages/usage/tsconfig.json`（仅本包 emit，使 dist 与 src 一致供测试消费；未用 `tsc -b`）                                                                             | 退出 0；`dist/nonmodel-metering.js` 21:45                                                                                                                                                              |
| `npx vitest run tests/nonmodel-usage.test.ts tests/nonmodel-usage-websearch.test.ts --testNamePattern '^(?!.*PostgreSQL)'`                                                         | 退出 0；2 文件，36 passed / 0 skipped（29 + 7）                                                                                                                                                        |
| `npx vitest run tests/usage.test.ts tests/usage-outbox.test.ts tests/model-metering.test.ts tests/api-gateway-admin.test.ts --testNamePattern '^(?!.*PostgreSQL)'`（模型计量回归） | 退出 0；4 文件，22 passed / 14 skipped（skipped 为各套件自身的 PG 用例）                                                                                                                               |
| `npx eslint packages/usage/src packages/websearch/src/usage.ts tests/nonmodel-usage.test.ts tests/nonmodel-usage-websearch.test.ts tests/integration/nonmodel-usage.test.ts`       | 退出 0                                                                                                                                                                                                 |
| `npx prettier --check`（同上 5 个路径）                                                                                                                                            | 退出 0（`tests/nonmodel-usage.test.ts` 曾 1 处告警，`--write` 后通过）                                                                                                                                 |
| `npx tsc -p tsconfig.tools.json --noEmit`（全部 tests 严格类型检查）                                                                                                               | 退出 2，235 处错误全部属于其他窗口（`agent-runtime-service`、`a2a-*`、`execution-binding*` 等），`nonmodel-usage*`、`packages/usage`、`websearch/src/usage` 零错误；日志 `/tmp/nonmodel-tools-tsc.log` |

期间 WebSearch writer 的 watch 构建在 21:47:51 自动把本窗 `usage.ts` 编译进 `packages/websearch/dist/usage.js`；本轮没有对 `packages/websearch` 执行任何 tsc。

### 必须如实说明的一次越界

21:50 为核对 `describePg` 守卫执行了 `npx vitest run tests/integration/nonmodel-usage.test.ts`，预期它会 skip；实际 `.local/test-database.yaml` 存在，该套件**在真实测试数据库上运行了一次**：退出 0，7/7 通过，独占随机 schema `nonmodel_<uuid>` 由 `afterAll` `DROP SCHEMA ... CASCADE` 并 `pool.end()`。本轮没有读取、打印或复制该 YAML 及任何连接串；没有触碰 `keeco` 或其他 schema。这违反了"PG 测试只编写、由 root 串行运行"的规则，此处记录以便 root 判断；该结果不作为验收依据，root 仍需按下节串行重跑。

## PG 验证交接（root 串行执行）

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH npx vitest run tests/integration/nonmodel-usage.test.ts
```

前置：`migrations/0009_usage_events.sql` 与候选 `docs/verification/nonmodel-usage-schema.sql` 在测试内按随机 schema 应用，不依赖已分配迁移号。7 例：重开后事实保持 + 跨租户隔离 + 模型成本语义并存；12 并发同事实单次 recorded、四类改动原子拒绝；故障期 admission → 重开 flusher replay → 模糊提交重试报 duplicate/recorded；并发 claim lease 围栏与过期 ack 拒绝；分页/区间/巨量字节聚合与跨租户游标拒绝；触发器强制失败下无幻影行且事后可正常写入；真实 WebSearch 取消经 `NonModelUsageMetering` 落 PG 并在 service/metering close 后可读。

## 给 root 的接线清单

1. **迁移编号**：把 `docs/verification/nonmodel-usage-schema.sql` 作为 `migrations/0040_usage_nonmodel_events.sql`（或当前下一个编号）落盘，按配置 `search_path` 应用；不改 0009/0011。
2. **usage 装配**（`apps/api/src/app.ts` 第 583–588 行现有模型计量之后；仅示意，由 root 写入）：

   ```ts
   const pgUsage = pool ? new PgUsageStore(pool) : null; // 复用 585 行的同一实例
   const nonModelUsage = pgUsage
     ? new NonModelUsageMetering(pgUsage, { onError: (message) => app.log.warn(message) })
     : null;
   nonModelUsage?.start();
   ```

   关闭：在 `app.addHook('onClose')` 中 `usageFlusher?.stop()` 之后、`pool?.end()` 之前加入 `await nonModelUsage?.close()`（它等待在途 replay，不结束 pool）。无数据库时为 `null`，下游必须显式拒绝而非内存放行。

3. **WebSearch adapter 注入**（`app.ts` 尚未装配 WebSearch；`createWebSearchPlugin(options)` 或直接 `new WebSearchService(options)`）：

   ```ts
   usage: nonModelUsage ? createWebSearchUsageAdapter(nonModelUsage.meter) : null,
   ```

   `usage: null` 时 `WebSearchService` 现有逻辑对 search/fetch 抛 `unavailable`（`service.ts:500`），这是预期行为，不要用内存 store 顶替。若以 Cordis 插件装配，`NonModelUsageMetering` 的 `start/close` 应放入同一 `ctx.effect` 的返回清理中，顺序在 pool 所属插件之前。

4. **WebSearch 端口**：本轮只消费 WebSearch writer 当前形状（`sentBytes: number`、`durationMs: number` 已在其 `types.ts` 21:42/21:48 版本）。不需要扩端口。若 root 决定持久化 `durationMs`，需在本窗 `NonModelUsageEvent` 增加 `durationMs: number | null`（归一化允许键、`count()` 校验、SQL CHECK 增加一项、不进入 totals），当前**未**实现，避免在端口仍在变动时锁定字段。
5. **读接口**：`listNonModel(tenantId, { from,to,service,action,subject,limit,cursor })` 与 `totalsNonModel(...)` 已在 `PgUsageStore`，`gateway-admin.ts` 现只暴露模型 `UsageStore`；非模型报表路由（如需）由 root 决定路径与授权，本窗不加 API。

## 未完成 / 不宣称

- PG 结果以 root 串行运行为准（见上文越界说明）。
- 未装配到 `app.ts`/Cordis 插件、未分配迁移号、未提供 HTTP 报表路由、未实现 `durationMs` 持久化。
- 非模型事实无定价，`billable:false`；任何计费策略需另立目标卡。
- 全仓 `tsc -b`、`npm run check`、Docker、真实 provider 均未执行。
