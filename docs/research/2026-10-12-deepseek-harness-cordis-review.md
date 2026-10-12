# DeepSeek Harness 与上游 Cordis：补丁、并发和资源评估

日期：2026-10-12（Asia/Shanghai）。状态：完成参考仓库更新、源码对照及隔离内核复现；未实施 KeeCo 内核修改，未运行 Harness 全量测试或生产负载压测。

## 1. 结论

Harness 对 Cordis 的主要增强是生命周期正确性、动态配置及装配可靠性；在 Cordis 之外增加了 Agent 工具调度、子进程执行和资源所有权管理。它没有把 Cordis 改成多线程执行器，也没有为所有插件提供 CPU、内存和故障隔离。

**Harness 与最新上游各有独立修复，不存在一方完整包含另一方的关系。** Harness 的重入清理明显更可靠；最新上游则已修复 Harness 仍能复现的更新监听器累积、加载期间配置更新丢失、空事件槽残留和 waterfall 重复调用问题。不能把 Harness 的包版本数字较大理解成包含最新上游。

## 2. 更新结果与版本

| 项目 | 本轮实际检出 | 说明 |
|---|---|---|
| DeepSeek Harness | `d743267388641bc76f17c45ce8b4c231aed1d32c`，提交日期 2026-10-09 | `/Users/zhpeng/workspace/opensource/deepseek-harness`；从 `5badb15009ae1756c3afe0ae0cef1faafc290ccc` 快进到 `origin/master`，更新后工作区干净 |
| Harness Cordis | 包名 `@deepseek-ai/cordis`，版本 `4.0.5-alpha.1` | vendor manifest 记录基线为上游 `4.0.0-rc.7` / `56b3d4f725681cf4556c1a8695a709cc3b6eed74`，叠加本地补丁 |
| 原始 Cordis | `c261dd2c13d65b1994adb1cdc10d7dba61542523`，提交日期 2026-10-10 | 新克隆 `/Users/zhpeng/workspace/opensource/cordis`；`main`，core 版本 `4.0.0-rc.10` |

“最新”仅指本轮获取的远端默认分支。此次 Harness 更新没有改变 `vendor/cordis/src`；整个 vendor 差异只有 Loader 的 `node-addon-require-builtin` 依赖范围从 `^0.1.6` 升至 `^0.1.9`。下文所述增强多数早已存在，并非此次更新新增。

版本与补丁清单：[Harness vendor manifest](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/vendor/README.md)、[Harness Cordis 包](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/vendor/cordis/package.json)、[上游 Cordis 包](https://github.com/cordiverse/cordis/blob/c261dd2c13d65b1994adb1cdc10d7dba61542523/packages/core/package.json)。

## 3. Harness 做了哪些改进

以下把相对原始 vendoring 基线的增强与最新上游的现状分开。依赖注入、Context 作用域、事件总线和 effect/disposer 原本就是 Cordis 的能力。

| 范围 | Harness 的增强 | 实际收益及边界 |
|---|---|---|
| Fiber/effect 生命周期 | setup 执行前登记所有权；异步清理结束前保留可等待的状态；同步 setup 失败回滚；UNLOADING 禁止登记新 effect；先建立子 Fiber 所有权，再通知观察者；隔离 teardown 通知异常 | 降低重入卸载、半初始化和提前报告清理完成造成的资源残留。最新上游已覆盖部分问题，但本轮仍复现 Harness 独有的重入和卸载期防护优势 |
| 配置求值 | 等依赖注入可用后才解析原始配置，服务替换后重新求值；嵌套 Include 保持子条目表达式的所属关系 | 避免配置过早访问尚未就绪的服务；不是执行隔离 |
| Volatile 配置 | Cosmokit 不可变引用、Schemastery `.volatile()`、Loader 比较与提交，发出 `loader/volatile-update` | 对明确声明的动态参数可原地更新，减少因调参重建 Agent/连接的开销；不是所有配置都可免重启 |
| Include 持久化 | 内容校验、patch 重应用、串行写入、有限退避重试 rename、卸载前后 drain、写入失败可见 | 改善热更新与落盘可靠性；加载仍有非事务性边界，不能推定激活失败会完整回滚旧树 |
| Loader/HMR | 修正 Fiber 实体身份、保留原始 module namespace、路径规范化、watcher 就绪时序、按运行时 API 形态识别 Node 内部加载器 | 减少热更新卡住、错误模块匹配和 Node 兼容问题 |
| 工程交付 | 独立 scope、源码固定、发布/类型配置和 API 文档 | 宿主能审计和维护框架；也必须自行跟踪并回合上游修复 |

证据：[Fiber 实现](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/vendor/cordis/src/fiber.ts)、[Loader 动态配置](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/vendor/loader/src/config/entry.ts)、[Include 写入](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/vendor/include/src/index.ts)。完整变更以 vendor manifest 的 23 项记录为准；例如 logger disposer、Loader Fiber 身份及 Node API 探测的修复，上游也已有对应提交，不能再统称为当前 Harness 独有优势。

## 4. 单线程问题是否仍然存在

**进程内 Cordis 插件的 JavaScript 仍在同一个事件循环执行。** `Fiber` 是插件生命周期对象，不是 OS 线程；`parallel()` 用 `Promise.allSettled` 分发异步回调，没有将回调搬到 worker。它支持 I/O 并发，不会让同步 JavaScript 利用多个核。同步 CPU 循环、同步 I/O、大对象处理等仍可能阻塞该宿主内其他插件和 Agent，宿主内 timer/AbortSignal 也无法在阻塞期间及时响应。

这不意味着整个 Harness 永远只有一个 OS 线程，也不意味着模型请求只能串行。Harness 上层已经有以下能力：

| 能力 | 实际实现 | 不能推出的结论 |
|---|---|---|
| 工具并发 | 每个 Agent step 默认最多 10 个可并发工具；exclusive 工具形成屏障；策略/结果有序，取消后 drain 已启动调用 | 此上限不是整个宿主的总并发上限；单 step 的 exclusive 不等于不同 Agent 对同一外部资源的全局锁 |
| 子智能体容量 | `maxActiveSubagents` 默认 8，关联父子链共享 activation pool；默认深度 1 | 不同根 Agent 有各自 pool；`spawn-in-process` / `fork-in-process` 仍共进程、共堆 |
| Node PTC | 每次模型代码在新 Node 子进程执行；有期限、帧/输出/未完成绑定调用上限，默认 old-generation heap 512 MiB | 不隔离普通 Cordis 插件；V8 old-generation 上限不等于进程 RSS 或子进程树总内存上限，host bindings 仍在宿主执行 |
| Python PTC（实验性） | 独立 CPython；CPU 时间和地址空间限制，默认 60 秒/512 MiB | 默认 profile 未启用；Windows 不支持，Darwin 不应用地址空间上限；不能当作全站统一资源治理 |

证据：[事件分发](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/vendor/cordis/src/events.ts#L183)、[工具调度](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/core/agent-loop/src/tool-calls.ts)、[子智能体池](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/subagent/subagent/src/manager.ts)、[Node PTC](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/ptc-runtime/ptc-runtime-node/src/index.ts)、[Python PTC](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/ptc-runtime-python/README.md)。

## 5. 隔离复现：双方各有优势，也各有遗留问题

从两份固定源码用 esbuild 各自构建最小 core bundle。Harness 使用自己的 vendored Cosmokit；上游使用其声明兼容的 npm `cosmokit@1.8.1`。Node `v24.18.0`。共 10 种场景、每版各一次最终完整执行；只创建进程内 Context、Promise 和短 timer，不启动应用、不连接业务库、不调用模型或真实浏览器。计时是阻塞机制示例，不是吞吐基准。

| 场景 | Harness | 最新上游 | 含义 |
|---|---|---|---|
| effect setup 内触发重启，再延迟完成 setup | 重启等到 setup 和清理完成 | 重启提前完成，延迟产生的清理未在该轮执行 | Harness 的所有权提前登记有效 |
| 卸载回调中再登记 effect | 拒绝；残留 0 | 允许；重启后残留 1 | Harness 防止清理期逃逸 |
| 同步 setup 抛错后的已收集清理 | 执行 1 次 | 执行 1 次 | 此例双方都已覆盖 |
| 插件每次启动登记 `internal/update`，连续重启 3 次 | 监听器数 `1 → 2 → 3 → 4` | 始终 `1` | Harness 有实际监听器累积；闭包及重复执行成本可能增长 |
| 注册并撤销 100 个不同事件名 | 保留 100 个空 key | 保留 0 | Harness 的动态事件名元数据不回收；固定事件名场景不等于无限增长 |
| 正在加载 config=1 时更新为 2，再完成原加载 | 实际只应用 `[1]`，最终仍为 1 | 应用 `[1,2]`，最终为 2 | Harness 仍可能丢失加载期间的更新 |
| 同一 waterfall 监听器调用两次 next | 末端执行 2 次 | 执行 1 次并报重复调用错误 | Harness 缺少 continuation 防重复保护 |
| 一个 generator effect 收集两个 disposer，先执行的那个抛错 | 另一个未执行 | 另一个未执行 | 两版同组嵌套清理都可被异常截断；不代表所有独立 effect 都会被跳过 |
| 清理 Promise 持续 pending | 60ms 观察时仍未结束 | 同左 | 源码均等待清理、无该层超时；释放测试 gate 后双方正常退出 |
| `parallel` 回调同步占用 CPU 80ms | 0ms timer 实际约 80ms 才执行 | 同左 | 两版的 parallel 都不是 CPU 线程池 |

原始结果：[results.json](evidence/2026-10-12-cordis/results.json)；复现脚本：[check.mjs](evidence/2026-10-12-cordis/check.mjs)。

Harness 遗留问题与上游修复可直接对应：[更新监听器 #56](https://github.com/cordiverse/cordis/commit/7d0a90dde2cc4ed6d3c1c6294e8f4fd758eb02c4)、[加载 revision #189](https://github.com/cordiverse/cordis/commit/c261dd2c13d65b1994adb1cdc10d7dba61542523)、[事件 key 回收 #51](https://github.com/cordiverse/cordis/commit/1c1a10e37e6e08abb280f267f50917e605a5e87c)、[waterfall #44](https://github.com/cordiverse/cordis/commit/5b195b3b90a1fffa7b59c7986a627576f542fcf8)。Harness 的局部增强与上游 API 已有差异，移植前应逐项适配，不能盲目整目录覆盖。

## 6. 资源问题：有局部约束，尚非完整治理

**已有的有效改进：** `jobs-local` 在启动 producer 前做 admission，每个 exact owner 默认最多 10 个 running/stopping job；每 job 活跃输出保留 256 KiB，结束后目标保留 16 KiB，未读数据有保留例外。浏览器 `SessionResources` 按实际 Agent 激活实例持有资源，单 Session 操作排队，其他 Session 可并行；attach 可独占，关闭失败保留占用。子进程层有进程树回收，Linux scope/Windows Job Object 的存在不能自动理解成已启用 CPU/内存配额。

**仍然存在的边界与风险：**

1. 普通插件、in-process 子智能体共享事件循环和堆，没有 Cordis 级每插件 CPU/RSS 硬配额。某插件同步阻塞或耗尽内存，仍可影响整个宿主。
2. 已检查的 step、父子链、job owner 限额都是局部限额，不能证明多根 Agent、多 Session 的总资源有上限。浏览器资源类本身没有最大 Session 数或总内存预算。
3. `jobs-local` 结束记录仍留在 Map，主要在 owner/service dispose 时删除；仅输出 ring 有界。长寿 owner 持续创建已完成 job，记录数量和总保留内存仍可增长。这是源码推断，未做长期堆压测。
4. 清理依赖合作：job producer 的 `cancel()` 返回但 `done` 不结束，会持续占用容量并阻塞 teardown；cancel 抛错时可强制结算，但实现明确警告可能遗留实际工作。Cordis 本身无法强杀宿主内任意 Promise。
5. 资源所有权不是全局互斥。浏览器 attach 锁只在对应 provider 实例内；桌面 provider 注册独占不是多 Agent 的桌面使用租约。仍需按真实共享目标协调观察—操作—验证。

证据：[Job 实现与限制](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/jobs/jobs-local/README.md)、[Job 记录及清理](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/jobs/jobs-local/src/index.ts#L625)、[浏览器资源](https://github.com/deepseek-ai/deepseek-harness/blob/d743267388641bc76f17c45ce8b4c231aed1d32c/packages/experimental/browser-use-runtime/src/index.ts)、[计算机使用边界](2026-10-11-browser-computer-use-cordis.md)。

## 7. 对 KeeCo 的建议（尚未实施）

保留 Cordis 作为受信服务装配、依赖和生命周期管理层有价值。优先评估 Harness 的重入清理、volatile 配置、Session 资源所有权；同时合入上游对应的监听器、revision、事件槽回收和 waterfall 修复，再用双方反例做回归。当前 KeeCo 自有实现并未在本轮逐项审计，不能直接把这些结果归为 KeeCo 已存在的缺陷。

对于 CPU 密集工作和需要故障隔离的插件，将执行放入受控子进程或 Worker；要求强制终止、整体内存预算或不受信代码隔离时优先独立进程，并在合适的 OS/容器层设置资源限制。协调层再按账号/执行节点/具体资源做总量 admission、排队和公平性管理，补齐清理期限、进程退出确认及历史记录淘汰。企业约束应跟随被使用的资源，不能借此恢复个人/企业工作空间切换。

这些是架构建议，不表示本轮批准或完成了 KeeCo 重构，也不表示迁入完整 Harness 能自动解决容量问题。

## 8. 复现方法与验证范围

在 KeeCo 根目录、Node 24 可用的 shell 中，使用上述固定 checkout：

```sh
cordis_review_tmp=$(mktemp -d)
npm pack cosmokit@1.8.1 --pack-destination "$cordis_review_tmp" --ignore-scripts --silent
tar -xzf "$cordis_review_tmp/cosmokit-1.8.1.tgz" -C "$cordis_review_tmp"
node docs/research/evidence/2026-10-12-cordis/check.mjs "$cordis_review_tmp" /Users/zhpeng/workspace/opensource/deepseek-harness /Users/zhpeng/workspace/opensource/cordis
cat "$cordis_review_tmp/results.json"
rm -r "$cordis_review_tmp"
```

前提：KeeCo 已有 `node_modules/esbuild`。本轮 npm tarball SHA-256 为 `b3aedc76e40b5cebf23e46b46701c101f8e00401562029893d2b2495fe61cc90`。脚本以各版本的原始 core 源码为输入，不修改参考仓库，也不需要它们的完整依赖安装或构建；时间观测可能随主机负载变化。

本轮没有运行真实浏览器/桌面驱动、OS 配额测试、长期堆测试或 Harness 全量测试。未变更 KeeCo 服务配置或触碰日常共享库。临时 bundle 和 npm tarball 在保存结果后清理；研究文档与复现脚本保留。
