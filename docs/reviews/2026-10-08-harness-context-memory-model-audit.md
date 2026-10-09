# Harness / Context / Memory / Model 实现排查

日期：2026-10-08（Asia/Shanghai）。范围：当前工作区，包括未提交重构。此记录以本轮源码及执行结果为证据，不继承此前审查文档的通过结论。本轮未修改产品实现、运行配置或共享业务数据库。

## 结论

四部分已具备实际职责拆分，普通执行和原生 harness 都有生产装配与恢复测试。但记忆来源校验与产品的“修改记忆”“多人继续任务”发生冲突；组件独立性测试也因记忆接口删除而失效。不能据此宣称整个闭环已完成。

| 部分    | 当前实现                                                                                                                                                 | 边界与限制                                                                                                  |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Harness | `packages/harness` 管原生循环、工具调度、Session 事件和恢复；`agent-runtime` 保留普通 driver/graph、Run 与账本；`execution-plane` 装配产品权限和执行桥接 | 两条执行路径并存；本轮真实进程中断恢复测试通过，不代表所有产品操作均已验收                                  |
| Context | `agent-context` 注册贡献者、历史投影策略和输入守卫；`agent-protocol` 提供中立契约、ContextPack、来源采用和输入校验                                       | 默认 `full`；`working-set-v1` 选择可验证的旧工具视图，主要生产来源为 Office；不是通用语义压缩或容量驱动规划 |
| Memory  | `CoreMemory` + `memory_records/versions/commands`，四作用域为 global/team/personal/agent；应用、HTTP 和 `memory.write` 共用记录服务                      | 当前实现是完整记录存取、CAS、幂等和遗忘；不应把已删除的经验巩固、材料目录、检索归档接口继续算作现有能力     |
| Model   | `model-gateway` 管授权、路由、凭证、额度和计量；`model-adapters` 管供应商协议；共同契约位于 `agent-protocol`                                             | 有派发前来源与路由复核、输入摘要及容量检查；普通请求在计数不可验证时仍可发送，严格调用预算则拒绝            |

## 发现

### 1. P1：任务更正已采用记忆后，下一次模型调用被自身写入阻断

位置：`packages/execution-plane/src/scoped-memory-lineage.ts:68–75`，关联 `core-memory-provider.ts:83–98` 和 `native-agent-tools.ts:677–731`。

`memory.write` 明确支持用户要求的更正/遗忘。但 lineage guard 读取当前 Run 及同 Session 全部成功模型采用记录，要求其中每个来源仍保持原 revision/digest。任务刚刚成功更正自己已采用的记录后，旧采用必然与新版本不同；下一次输入校验抛出 `memory_history_changed`。重新组装当前参考资料也无法消除账本里旧采用造成的阻断。用户可能看到写入成功，但模型无法继续确认或完成后续工作。

本轮在真实隔离 PostgreSQL 中复现：

1. 记录 revision=2，普通和原生账本各写入一次合法成功采用，校验均通过。
2. 当前普通 Run 经实际 `PgCoreMemoryProvider.command` 更正该记录，返回 revision=3。
3. 再执行同一 Run 的实际 lineage guard，得到 `memory_history_changed`。

这是数据库和实际服务/守卫层的复现，未冒充完整浏览器或真实模型端到端结果。

修复方向：为明确授权的记忆变更设计可验证的上下文接续，撤下依赖旧版本的输入并重新采用当前版本；不要简单跳过来源检查。更正、遗忘和外部撤权应分别覆盖普通/原生执行及同 Session 后续 Run。

### 2. P1：共享 Session 换发言人会误拒绝仍获授权的团队记忆

位置：`packages/execution-plane/src/scoped-memory-lineage.ts:30–46,62–67`。

查询会纳入同 Session 其他用户 Run 的采用记录，随后却要求历史 `memory.scope.userId` 等于当前提交者。A 使用团队记忆完成一轮后，B 在同一共享任务继续，即使 B 当前也能读取完全相同的团队记录，仍会得到 `memory_lineage_origin_denied`。全局记忆也受此条件影响。

本轮以实际 guard 做定向单元复现：历史主体 Alice、当前主体 Bob；相同 tenant/session/source ID/revision/digest，目的地复核成功，当前 Memory provider 返回双方均获授权的团队资料。只改变主体就触发上述拒绝。此项使用替身提供数据库行和当前授权结果，尚未执行双账号共享 Session 的完整 HTTP 流程。

修复方向：按来源所属作用域及当前目的地权限校验共享复用；个人资料仍应维持严格隔离。不能把“历史调用者必须相同”作为所有作用域的统一条件。

### 3. P2：组件独立性验收已失效，构建通过不能发现

位置：`tests/model-component-independence.test.ts:57–63`。

测试的独立 Node 子进程仍从 `@keeco/memory` 导入 `InMemoryPersonalMemoryCatalogStore` 与 `PersonalMemoryCatalogService`，但当前根入口只导出 CoreMemory、materials 和 plugin。实际失败为：

```text
TypeError: InMemoryPersonalMemoryCatalogStore is not a constructor
```

该代码位于字符串内，不受普通 TypeScript 类型检查保护，所以本轮服务端构建和 tools 类型检查均通过，运行测试才暴露问题。需要按当前记忆端口重写验收，继续证明无需加载执行器即可组合 Memory、Context 与两种模型适配器；不要删除测试或恢复旧记忆服务来让它通过。

### 4. P1（升级路径）：迁移实际删除旧记忆，README 却承诺保留

位置：`migrations/0216_core_memory.sql:45–68`；冲突说明在 `packages/memory/README.md:29–34`。

当前 0216 删除 identity/agent 的旧 memory 列，以及旧偏好、经验、巩固、材料目录、workbench 等表；也清除带旧来源标记的记录。README 仍称 0216–0219 会完整迁移且“不删除旧表”，但当前目录只有 0216。正常迁移器未对此新增与 0113/0154 类似的显式切换门槛。

因此，对有旧数据的环境执行当前完整迁移会丢弃这些数据。当前 schema 测试本身就断言“旧数据和表消失”，且本轮该测试通过。这是已确认的升级行为，不是推测。若清空旧原型是既定决定，也必须修正交付说明并明确适用环境，不能让普通升级依赖相反的文档承诺。本轮仅在测试生成的隔离 schema 执行，未对共享业务库运行迁移。

README 的 `/workbench`、个人材料目录、独立检索与归档等段落也已与当前 package exports/源码不符。

## Context 与模型容量的现状

- 当前本地配置仅覆盖贡献者超时，Context 策略仍使用默认 `full`。
- `PgCoreMemoryProvider.readMaterials` 会选取可用作用域中所有 enabled、非空的完整记录，没有按任务相关度排序或按容量选择。
- `compactAgentContext` 实际完整复制 transcript；`maxCharacters` 等旧配置不再施加截断。不能把这些字段当作已生效的容量控制。
- 网关在可证明超容时拒绝；缺少计数、模型容量或输出预留时可得到 `unknown`，普通请求继续派发。`callBudget` 要求可验证的 `fits`。
- 因而长任务与大量记忆仍可能持续增大输入，最终由供应商拒绝或增加延迟/成本。当前工作集策略、字节估算和回归通过都不等于已经证明 token/费用下降。
- 本轮检查的 Memory 实现和生产贡献路径未发现重新接入 tl-memory/OpenViking 旧桥接。

## 本轮验证

- `npm run build:server`：通过。
- `npx tsc -p tsconfig.tools.json --noEmit`：通过。
- 第一组 12 文件：125 通过、1 失败；唯一失败为上述组件独立性测试。
- 第二组 8 文件：155 全通过，实际运行 PostgreSQL 测试，包含原生进程 SIGKILL 恢复、API/worker 生产装配、供应商计数和 ContextPack/reassembly。
- 两项定向复现测试通过，证明上述不期望行为确实存在；它们不计为缺陷已经修复。临时测试文件执行后移除。
- `node scripts/check-boundaries.mjs`：失败项为 `packages/websearch/src/proxy-policy.ts` 直接读取环境变量；另有已登记的 cordis loader 基线。未报告新的四组件分离违规。
- 本地 8080 检查期间曾短暂 502；最终复核首页与 ready 均为 200，页面含 `/@vite/client`。4310 API 在检查期间自动重启，最终 PID 43965，父进程 55730，处于现有 `scripts/dev.ts` → `node --watch` 管理链，工作目录为当前工作区。未修改或重启该管理链。
- 未调用真实收费模型，未验收登录后浏览器交互，未运行全仓测试。

第一组：

```sh
npx vitest run tests/model-component-independence.test.ts tests/context-composition.test.ts tests/context-budget.test.ts tests/dispatch-model-client.test.ts tests/native-model-input.test.ts tests/native-live-input-refresh.test.ts tests/core-memory-input.test.ts tests/core-memory-plugin.test.ts tests/core-memory-evidence.test.ts tests/memory-service-retirement.test.ts tests/working-set-context.test.ts tests/harness-package-closure.test.ts
```

第二组：

```sh
npx vitest run tests/core-memory.pg.test.ts tests/core-memory-schema.pg.test.ts tests/production-execution-wiring.test.ts tests/provider-input-count.test.ts tests/native-process-recovery.pg.test.ts tests/context-pack.test.ts tests/saved-context-reassembly.test.ts tests/native-history-context.test.ts
```

建议先解决记忆写入接续和共享主体误拦截，再恢复当前接口的独立性验收，并校准迁移/能力文档。容量驱动的上下文选择与真实质量、token、费用基准作为后续独立验收。
