# Cordis 内核整改实施计划

**Goal:** 根据内核审查与代码复核，完成故障可见性、释放确认、Loader 归属、运行期必需能力准入及保持契约的内核优化，并用隔离测试验证。

**Architecture:** 保留现有 Context/Fiber/Loader 与宿主权威。通知和装配校验明确区分，释放报告使用生命周期结果，所有者比较使用稳定身份。此计划落实内核审查，不以全部领域迁入单树作为这些修复的前提；单树导出作用域和业务根迁移仍由原架构计划管理。

**Tech Stack:** TypeScript、仓库本地 Cordis、Vitest、Node 24。

## 约束与复核修正

- 在当前工作区修改，保留其他任务的未提交内容；不创建提交或发布。
- 开发阶段仅阅读、编辑和静态核查，全部开发和静态交接完成后集中构建及验证。内核测试不访问业务数据库、不调用模型；业务调用验收只能使用隔离资源与真实模型。
- `buffer.slice(startLength)` 漏诊断不等于 disposer 异常也丢失；释放确认不依赖任何日志窗口。
- `ctx.emit` 的 accessor 读取不经过 `internal/get`；空监听列表不会产生监听器 bind。
- Loader 的 `entry.loader` 可能是追踪代理；必须按原始身份判定归属。
- 事件动态 thisArg、filter、prepend、分发快照、装配抛错均属于保留契约。
- 运行期已有实时快照和依赖传播；补足的是必需能力失效后的宿主准入与诊断闭环。

## 执行项

### K1 日志与释放确认

文件：`packages/cordis/src/logger.ts`、`packages/harness/src/host-core.ts`、宿主日志装配入口、`tests/cordis-kernel-remediation.test.ts`、宿主生命周期测试。

1. 调整 ERROR/WARN/INFO/DEBUG 顺序，提供有界 O(1) 写入缓冲和安全诊断格式化，保留消息序号。
2. 宿主在启动期间及清理结束前保持进程日志可用，并接入 monitor；exporter 故障不能阻断其他 exporter 或资源清理。
3. 移除释放流程按日志推断成功的逻辑，逐项汇总真实 disposer 异常，保留失败重试及包使用权释放条件。
4. 补充缓冲滚动、warn、exporter 故障、无关日志不影响释放与真实失败不被掩盖的用例。

### K2 Loader 归属与配置执行边界

文件：`packages/cordis-plugin-loader/src/core.ts`、`config/isolate.ts`、`config/utils.ts`、受信 composition/代次 Loader、内核整改测试。

1. 建立可跨追踪代理使用的 Loader 所有者比较；所有全局和隔离钩子在处理前检查归属。
2. 保留树载体和子 Fiber 的现有处理边界；跨 Loader 同名 isolate 标签独立，Loader 内共享标签仍共享。
3. 明确受信字面量 composition 与批准 include 表达式的边界，不凭 JSON 字段执行 JavaScript；对现存表达式调用点完成兼容审计再移除不必要求值路径。
4. 用两个实际 Loader 验证配置只处理一次、更新持久化只调用所属树、隔离标签不串用、释放不破坏另一 Loader。

### K3 通知异常隔离

文件：`packages/cordis/src/events.ts`、`fiber.ts`、`packages/harness/src/runtime/agent.ts`、`session.ts`、整改测试。

1. 提供明确的非否决通知分发方式，隔离每个监听器同步异常与异步 rejection。
2. 业务通知和生命周期观察使用该方式；创建/装配校验保留传播异常与回滚。
3. 合并 Harness 重复实现；保留动态 thisArg、filter、顺序和分发快照。
4. 验证错误监听器不饿死其余通知，装配错误仍阻止创建，取消/清理仍可确认。

### K4 运行期健康与准入

文件：`packages/harness/src/host-core.ts`、`packages/plugins/src/composition/mount.ts`、相关 API/Worker 宿主入口、宿主测试。

1. 必需核心 Fiber、必需条目和服务运行期不可用时关闭相应准入，报告实际状态与缺失依赖。
2. 区分准备、主动重配、排空、关闭与运行期故障；不得把正常关闭当作新故障。
3. 故障候选不取代健康旧代次；已接受工作仍由原有租约/排空管理，不自动迁移绑定。
4. 验证挂载后失败、依赖撤回、恢复边界、旧代次隔离及重复释放。

### K5 保持契约的内核优化

文件：`packages/cordis/src/{reflect,utils,events,fiber,logger}.ts`、`tests/cordis-kernel-remediation.test.ts`、内核基准。

1. 服务读取按真实分支消除无监听的 waterfall 和不必要 Error；有拦截器时保持既有诊断契约。
2. 按上下文及原对象缓存 traceable，不跨 shadow/isolate/intercept 串用；Logger 缓存包含名称与有效拦截配置。
3. 分发通过动态 call/apply 减少绑定分配，空 internal/dispatch 快速返回；注销保留 prepend 与快照语义。
4. 服务变更通知索引与提供者索引必须覆盖动态 inject、隔离迁移、卸载与重载；不能保留失效 Fiber。
5. 同步 disposer 不创建超时计时器，保留逐项逆序、在途清理合并及失败重试。栈采集优化以不丢失异步诊断来源为界。
6. 准备可重复的独立内核基准；最终验证时对比原始基线与整改结果，不预报性能收益。复杂优化若测量不支持，其结论和保留原因逐项记录。

### K6 元数据、文档与验收

文件：Cordis Plugin 类型、KeeCo composition 元数据层、审查报告、单树设计中对应条目、本计划。

1. 将业务元数据声明移入 KeeCo 层，保持既有插件类型使用及公开投影契约；保留运行时 FiberState。
2. 删除重复服务属性赋值；明确服务名残留的界限，不破坏其他隔离域同名服务。
3. 同步审查中的影响边界及不可直接照用的建议，记录实现与未验证范围。
4. 静态交接后统一执行相关构建、内核/Loader/composition/宿主测试、边界检查与基准；依赖真实业务环境的验收另列证据，绝不以模拟模型代替。

## 当前进度

- 2026-10-29：K1–K6 的本轮内核与宿主范围已实现并完成集中验证。服务端构建及定向 lint 通过，68 项定向回归通过，8 项内核微基准已保存基线与当前样本。
- 验证中补充修复：清理失败后的 Loader/Fiber 引用保留、异步 exporter rejection、已格式化日志的占位符重复解释，以及被注销节点的 disposer 引用释放。
- 全仓工具类型检查仍有 4 项既有错误、边界检查仍有 5 项既有问题；扩展插件文档检查 1 项因 model-routing 文档缺失失败。没有修改检查规则绕过。
- [验证记录与基准](../reviews/evidence/2026-10-29-cordis-kernel/README.md) 列出具体证据、复现命令及未验收范围。单树领域迁移、历史非 Harness Worker 路径统一治理、真实模型与安装验收均不属于本轮完成声明。
