# Run 工作状态首版验证

依据：[整体设计](../plans/2026-10-07-long-running-agent-context-memory-system-design.md)第 5、7、9、10 节。属于 P2 增量，不能视为整个 ContextPack 或 Memory System 已完成。

## 分层实现

| 层 | 实现 | 权威与替换边界 |
| --- | --- | --- |
| 执行事实读取 | `RunStore.getWorkingSnapshot()`；内存与 PostgreSQL 实现 | 原始 Run、调用账本继续是事实来源；读取不派发工具 |
| 状态投影 | `projectTaskWorkingState()` | 纯函数，输出版本、水位、当前计划声明、补充采纳状态和调用事实；不依赖模型或 Memory Provider |
| 授权接入 | `taskWorkingStateContributor()` | 仅读取服务端指定 Run，核对 principal、binding、空间和 Session；读取前后检查当前权限与执行代次 |
| Context 采用 | 已有共用参考资料端口 | 普通运行与原生 Harness 采用相同来源/版本/digest 封装；参考文字保持字面值，不提升成系统指令 |
| 生命周期装配 | API 和自建 Composer 的 worker 注册一次 | 原生代次借用端口；消费外部 Composer 的 worker 由该服务所有者负责来源装配 |

没有新增长期记忆表，也没有更改已有调用事实、原始 transcript 或执行循环。首次无进展、无用户补充时不注入空状态；无身份的 trusted-local 路径不读取跨任务材料。

## 恢复与事实边界

- 模型声明的 `completed` 只进入 `reportedPlan`，不代表验证了任务成功。只有成功的 `agent.plan` / `agent.finish` 回执可提供计划字段，其他工具的相似 JSON 不被当成计划。
- 旧代次计划不自动成为当前计划，但回退不会抹去已发生的外部效果。旧代次普通工具的终态元数据单独保留；所有代次的未决/未知调用完整保留，不能依据回退或取消就认定外部效果已撤销。
- 当前代次最近 12 个终态回执用于快速定位，并显式报告总计和未列出的数量。这不是历史压缩；完整回执仍由账本和原有 transcript 保存。未决调用、用户补充及旧代次效果未按这个窗口裁剪。
- 计划与回执只携带必要元数据；不会把普通工具的大正文或参数再复制到模型工作状态。初始请求仅保存摘要引用，原文仍在 transcript。
- 传统 Driver 有明确的 `adoptedSteers` / `pendingSteers`；原生路径没有相同采纳权威时报告 `unavailable`，不把“已投递”推断为“已采纳”。
- 水位摘要规范化 JSON 字段顺序，避免 PostgreSQL jsonb 与内存存储仅因键顺序产生不同水位。投影及内存快照不会通过对象引用改写原始事实。
- Session 成员/停止/委派授权在读取前后复核；Run 结束、身份变化或 generation/driverVersion 改变会拒绝该次贡献。没有跨轮次授权缓存。

## 验证

Node 24；`npm run build:server` 通过。以下 10 个测试文件 104 项通过，包含真实隔离 PostgreSQL schema 和 API/独立 worker 装配测试；模型请求使用测试 Provider，不是线上质量评测：

```sh
npx vitest run tests/task-working-state.test.ts tests/task-working-state.pg.test.ts tests/context-composition.test.ts tests/reference-context-port.test.ts tests/native-context-identity.test.ts tests/production-execution-wiring.test.ts tests/context-contributors.test.ts tests/session-evidence.test.ts tests/office-history-context.test.ts tests/boundaries.test.ts
```

`tsc -p tsconfig.tools.json --noEmit`、改动文件 ESLint 与 `git diff --check` 通过。

本地继续由当前工作区 `scripts/dev.ts` 管理。核验 API 进程工作目录为 KeeCo 当前目录，8080 readiness 为 `ready: true / release: development`，4310 liveness 为 alive；8080 HTML 包含 `/@vite/client` 与 `/app/main.tsx`。

## 尚未完成

1. 这是 **Run 内工作状态首版**，尚不是跨 Run 的 Session 目标、问题、审批、资源版本、依赖冲突以及检查点/增量的完整投影；回退后的 Driver 计划是否继续采用也需要显式覆盖证明。
2. 首版的 Run 行和授权复查仍读取完整 driver/input；该项已由后续[轻量事实读取增量](./2026-10-07-memory-record-core.md)解决，新增 `getWorkingIdentity()` 并缩小快照字段。仍未测量线上组装延迟。
3. 当前状态是追加的参考材料，尚未用它替换任何历史。未做真实 tokenizer、供应商调用质量或 token 费用对照，不能宣称这个增量已降低模型成本。
4. 记忆核心、个人写入/纠正/撤销/导出闭环、经验候选、源权限失效、异步巩固与 Provider 契约验收仍在后续阶段。

后续继续按原计划分层实现，保持个人使用闭环优先；整体目标仍在进行中。
