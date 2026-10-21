# 统一数据插件 G0 研发验证记录

日期：2026-10-19。结论：**三条 G0 工程闭环通过，可继续推进依赖这些基础的首阶段研发。** 这不是完整 DataMind 能力交付、正式发行包或真实模型质量验收。所有验证使用临时 SQLite、附件根、合成账号与临时发行密钥；没有将测试包安装到日常宿主。

## 已实现与验证

| 闭环              | 实际实现                                                                                                                                               | 验证结果                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G0-A 安装与执行   | SQLite 标准安装存储；第一方签名服务包规范器及代码 owner；显式本地 HTTP 组合入口；生产 data.query target 和既有 Session/Cordis 接线                     | 7 项通过。两个真实代码包经 HTTP 导入/安装；旧任务执行 1.0.0、新任务执行 2.0.0；重启保留代码/配置绑定；撤销两者均拒绝；篡改/未知发行者/ABI 拒绝；确认丢失恢复；单 SQLite owner；引用保护；dispose 失败不冒充释放成功 |
| G0-B 原 owner     | Memory 个人 SQLite 命令/材料 owner；Skills SQLite store 与原 SkillService 发布；文件版本预览、原子命令与回执；data 统一存取路由                        | 6 项通过。保存/重启/召回/更新/越权拒绝；相同 command 重放；原文编辑使文件预览过期；创建/复制重试不重复；事务失败时文件与回执一起回滚；Memory/Skill 不写入 data 私有副本                                             |
| G0-C 跨数据与证据 | 可执行引用/查询/证据合同；原 DocumentStore 适配；SQLite 派生 generation/head；文档向量、图关系、CSV 表格、精确关联聚合；生产模型网关适配与持久次数预算 | 10 项通过。文档条件→关系对象→两表计算→原文复核；0.10+0.20 精确得到 0.30；缺失/冲突/币种/精度/来源失效均显式处理；否定语境的条件提及不算有效条件；取消/撤销、未知 token、预算重启及候选失败保留旧 head               |

关键实现入口：

- `packages/plugin-platform/src/standard-sqlite.ts`、`trusted-service-owner.ts`。
- `packages/imports/src/standard/trusted-service.ts`、`apps/api/src/local-data-plugin.ts`。
- `packages/plugins/src/builtin/data/`：合同、原 owner 路由、资源适配、generation、预算、模型端口、跨数据执行器、会话注册与执行 target。
- `packages/plugins/src/builtin/memory/engine/src/sqlite.ts`；`skills/service/src/sqlite.ts`、`personal-owner.ts`。
- `packages/plugins/src/builtin/files/sqlite.ts`：command/lookupReceipt/version，所有效果与回执在同一个事务提交，原 owner 版本变化映射为 409。

文件预览版本目前保守地覆盖该 actor 的整个目录及所有可见文档/附件元数据；无关文件变化也可能要求重新预览。安装/Skills SQLite 采用有界事务快照，与原有单 owner/请求容量约束一致；不是对大规模数据的性能承诺。Memory 的本地实现当前只提供个人 scope。

## 验证命令与结果

```sh
node scripts/acceptance/data-plugin.mjs
npm run typecheck
npx vitest run tests/session-plugin-composition.test.ts tests/local-plugin-storage.test.ts tests/core-memory-plugin.test.ts tests/agent-skills-standard.test.ts tests/model-native-gateway.test.ts tests/model-governance-request-id.test.ts tests/artifacts-reference-protection.test.ts
npx vitest run tests/skills.test.ts -t 'skills lifecycle \(memory\)'
```

- G0 验收：23/23，通过；脚本先构建当前工作区，再运行三组用例并清理临时报告。最近一次测试进程约 4.68 秒，包含模块转换，不能用作产品查询延迟。
- 相关回归：39/39，通过。
- 原 Skills 内存合同回归：7 项通过；4 项不匹配筛选/依赖 PostgreSQL 的用例跳过，不计入通过数，没有执行共享库测试。
- `npm run typecheck`：通过（退出码 0），包括服务端构建、工具/测试 TypeScript 和客户端类型检查。
- Harness 边界：将本轮前后的 `git diff -- packages/harness packages/execution-plane/src/harness` 保存后逐字比较，结果相同。原工作区已有 agent-loop 改动，本任务未重置也未修改它。没有更改本地运行配置或切换检出目录。

总计本轮相关 **69 项已执行测试通过**；跳过项不计入。故障验证采用持久化边界的失败注入和服务关闭重开，并未将其描述为真实断电/SIGKILL 验证。

## 证据强度与后续边界

1. 安装测试使用真实签名字节、真实 HTTP 安装路由、SQLite、ArtifactService、代码装载器、data query target、Harness/Cordis 和原生工具桥。用于验证版本差异的是合成服务包；会话 ledger/run 查询为夹具。正式宿主仍需在 W3/W12 中配置发行公钥、实际 run 授权/终态清理及商店产品入口。
2. 生成与 embedding 均走生产模型网关、SQLite 模型目录、凭据解析和 onStart/settle；HTTP 上游是本地确定性替身，真实模型质量为 **not_run**。实际 quota/usage 生命周期必须由正式宿主注入，测试计量表不能直接用于生产。
3. G0 的策略文档用 `Condition: relation=object` 显式表达条件，图是有来源的关系表；这一限制使逻辑与证据可确定复核。自然语言语义抽取、实体消歧、一般多步规划、复杂政策和未见问法质量仍是 W7/W9 的研发与实测任务，不能将当前纵向样例当作通用 DataMind 成品。
4. 完整工具集、默认应用入口、所有文件格式、后台同步/租约恢复、修正传播、构建导出、完整 UI 及 W13 首阶段发布验收没有在本轮冒充完成。当前适合继续做这些工作，不适合宣称“用户安装后完整能力已上线”。

实现决策见[分发与装载 ADR](../plans/2026-10-19-trusted-data-service-loading-adr.md)，算子/fixture 与上游基线见[可执行基线](../research/2026-10-19-data-plugin-baseline.md)。没有退回单纯资料搜索：三个数据面通过真实数据依赖形成计算证据；Memory/Skills 保持原 owner 所有权。
