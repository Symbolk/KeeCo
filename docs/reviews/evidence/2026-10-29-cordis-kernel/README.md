# Cordis 内核整改验证记录

日期：2026-10-29。范围对应 [整改计划](../../../plans/2026-10-29-cordis-kernel-remediation.md)，本记录只确认下列内核及宿主边界。

## 实现与验证

- **日志与释放**：修复默认 warn 过滤；环形缓冲保留有界格式化文本，避免保留插件参数对象及重复解释占位符。exporter 同步异常、异步 rejection 和同步重入不阻断其他 sink。API 接入进程日志与 monitor，Worker/Harness 接入进程日志。释放报告只依赖 disposer 结果；用例还发现并修复了失败清理后从失活 Context 重取 Loader 导致无法重试的问题。
- **Loader**：所有者 token 可跨追踪代理比较，全局配置/更新/插件及隔离钩子均检查归属。两个实际 Loader 的同名标签、更新持久化和释放互不干扰。TrustedLoader 初次及后续配置保持字面量；更新遇到 `__jsExpr` 同步拒绝，旧插件保持活动。批准的 include 表达式机制仍保留，不宣称任意同进程代码被沙箱隔离。
- **事件**：新增 `emitSafe` / `invokeSafe` 供非否决通知使用。生命周期状态观察、释放观察及已有业务安全通知共用实现；普通 `emit` 与创建装配仍传播错误。Session 保留提交前选择回调、提交后调用的边界，没有更改 `session/created` 或持久化 flush 的失败契约。
- **健康与准入**：Harness 在候选激活和新租约申请时检查必需 Fiber/服务，API 在请求入口检查宿主必需条目。故障候选不替换健康旧代次；持有租约不被迁移；修复可恢复健康，但不能重开已排空的准入。
- **热路径**：按真实读取分支减少 Error/waterfall；traceable 按上下文与原对象缓存；Logger 缓存考虑名称、有效级别和来源 Fiber；事件动态 apply 保留 this/filter/prepend/快照；服务提供方及注入方建立索引；同步 disposer 不创建超时计时器。注册时来源栈仍保留，没有采用会丢失异步来源的懒采集建议。
- **元数据**：`session`/`ConfigSchema` 移到 `@keeco/plugin-metadata`，内核只定义运行契约；相关插件、会话投影和 UI 状态测试消费该业务类型。保留运行时 FiberState，移除服务属性重复赋值。服务名声明仍按原约定保留，未承诺无限动态服务名自动回收。

## 检查结果

- `npm run build:server`：通过。
- 9 个定向测试文件，**59/59 通过**：`cordis-kernel-remediation`、`cordis-generation-health`、`cordis-runtime-admission`、`cordis-lifecycle-regressions`、`cordis-plugin-composition`、`plugin-composition`、`cordis-composition-revisions`、`cordis-session-assembly`、`ui-plugin-state`。
- `foundation.test.ts` 中启动覆盖、重复关闭、释放失败、启动回滚、根释放、配置 revision、SSE 关闭与关闭失败后清理等 **9/9 通过**，其余 13 项未运行。本轮以上共 **68 项定向回归通过**。
- 本次源文件、新增测试及基准脚本的定向 ESLint：通过；`git diff --check`：通过。
- 扩展运行 `plugin-documentation-config.test.ts`：3 项通过，1 项失败。失败原因是 `model-routing` 不在文档 inventory 中；对应 profile、catalog、文档读取器和 inventory 均未在本次修改。
- 全工具层 `tsc -p tsconfig.tools.json --noEmit`：仍有 4 项未修改文件错误：`desktop-folder-grants.test.ts:64` 的空元组索引；`mac-store-sign.test.ts:5` 和 `mac-store.test.ts:8` 的脚本声明缺失；`mac-store.test.ts:110` 的参数数量不符。本次新增测试及元数据迁移产生的类型问题已修复。
- 全仓 `node scripts/check-boundaries.mjs`：仍有 5 项未修改文件问题：`cordis-plugin-loader/src/platform-node.ts`、`external-agents/native-running.ts` 的环境变量访问；`memory/client/index.tsx → memory/management.ts → composition/control.ts` 的前端后端依赖链（两项）；原 Loader index 的过期 known-violation 记录（一项）。未修改规则或添加豁免。

以上测试未调用模型、未访问共享业务数据库，也没有用模拟模型替代真实模型。HTTP 用例使用 Fastify inject；临时测试资源由用例清理。测试过程中未切换本地运行目录、未改运行配置或日常数据。

## 微基准

原始数据：[baseline.json](baseline.json)、[current.json](current.json)；机器、编译选项和源码摘要：[environment.json](environment.json)。基线源提交 `d5e2d345c13cf797ef265e2df72a93da42841358`，基线源码与工作区均使用 Node 24.18.0、TypeScript 5.9.3、ES2023，以及同一未修改的 cosmokit。基线按文件独立转译到临时目录，当前实现来自通过构建的工作区 dist；不切换运行中的 checkout。

每项预热后取 5 次样本中位数，单位 ns/op；每次采样前执行 GC。按基线、当前实现顺序在同机测量，不含数据库、模型、进程日志输出或网络开销。

| 场景                                 | 基线 ns/op | 当前 ns/op | 基线耗时 / 当前耗时 |
| ------------------------------------ | ---------: | ---------: | ------------------: |
| service-read-child                   |       1498 |        265 |               5.66× |
| service-method-child                 |       2103 |        988 |               2.13× |
| emit-empty                           |       1533 |        382 |               4.01× |
| emit-ten-listeners                   |       6479 |       2022 |               3.20× |
| logger-info-ring-full                |       2427 |       2079 |               1.17× |
| synchronous-effect-create-release    |      44634 |      27852 |               1.60× |
| provider-restart-small-root          |      44538 |      25997 |               1.71× |
| provider-restart-200-unrelated-pairs |     206317 |      25971 |               7.94× |

数据支持保留本轮优化，但只是合成内核场景，未验证线上吞吐、内存峰值、端到端响应时间或跨设备收益。Logger 环形写入为 O(1)，读取完整快照仍为 O(n)。来源栈保留是诊断契约取舍，未声称所有 effect 成本已消除。

复现（先确保工作区服务端构建完成）：

```sh
npm run build:server
node scripts/bench/cordis-compare.mjs d5e2d345c13cf797ef265e2df72a93da42841358 /tmp/keeco-cordis-comparison
```

## 本轮未验收或后续范围

- 未进行真实模型业务调用、桌面 DMG 安装或在线生产验收，不能据此声称这些路径通过。
- 全部业务域迁入单根、导出作用域同时约束属性/`ctx.get()`/隔离存储三条路径、非 Harness 的历史 Worker 调度闭包治理，仍属于单树架构计划。本轮 Worker 接入日志，Harness Worker 路径复用代次准入；不宣称所有历史 Worker 路径已经统一准入。
- 故障诊断和关闭准入不等于自动退出进程或自动修复。进程重启策略、持久化健康历史与全面泄漏分析不在本轮已验证范围。
- 全仓遗留检查失败如上记录，没有将局部通过当作全仓通过。代码仍留在当前工作区，未创建提交或发布。
