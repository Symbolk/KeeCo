# 封存操作范围的工具上下文投影

日期：2026-10-08。

本轮实现长运行上下文设计中的一个工具定义切片，不代表完整设计完成，也没有更新运行服务或迁移共享数据库。

## 问题与实现

普通 Agent/Graph 路径已有 operation 枚举过滤，但会丢失声明中的 const、pattern、allOf 等限制。原生 Harness 原先只根据封存绑定筛选整个工具，复用多操作工具时仍会向模型展示完整的 operation 枚举。

新增 `packages/agent-runtime/src/execution/tool-schema.ts`，两条执行路径共用同一投影函数：

- 按封存操作范围缩小枚举，保留其他约束；无封存操作时保持既有行为。
- 对根对象的 oneOf/anyOf，只删除能根据必需 operation 的 const/enum 确定不可能命中的分支。可省略 discriminator、引用、未知结构和嵌套 arguments 保留原样；重叠 oneOf 分支不合并。
- 空交集使用合法且不可满足的约束，不生成非法的空 enum 或空组合数组。
- 原始工具声明不被改写；执行权限仍由现有执行绑定和调度校验负责。

原生接点在当前 Run 的 prompt assembly 阶段投影，并将同样的定义传给历史 Composer。ContextPack 的采用校验、输入摘要和计量所见的工具定义与最终请求保持一致。固定 operation 的工具不注入额外参数；父任务的投影不泄漏到子作用域，兄弟任务各自使用自己的绑定。恢复后重新安装相同投影。

## 验证

相关测试 3 个文件共 131 项通过：

- `tool-schema-projection.test.ts`：约束保留、原始定义不变、JSON Schema 校验语义、未知/可选/引用分支、重叠 oneOf、空交集。
- `native-history-context.test.ts`：真实原生循环的多轮调用与 orchestrator 重建，历史输入与最终工具定义一致、ContextPack 摘要验证、兄弟与子作用域隔离、固定操作工具。
- `execution-binding-authority.test.ts`：普通执行的封存工具面、授权收窄和现有执行权威回归。

后端构建、测试代码 TypeScript 检查、受影响文件 ESLint、架构边界与差异空白检查通过。无真实供应商模型调用。

## 限制与后续

这不是按需工具发现。原生模型适配层在不支持 toolUpdate 时会清除 deferLoading 并发送全部定义，单纯添加该标记不会节省输入。

当前优化只对受限操作集合及可证明排除的结构分支有效。描述文本不自动改写，已授权的完整工具面仍会发送。指定高成本会话的 Office 长描述与历史回执问题不能据此宣称解决；本轮没有测得真实 Token、费用或任务质量变化。

下一阶段需要单独设计有授权边界、可恢复选择状态和回退策略的工具发现机制，再用受控任务验证总成本、额外发现轮次与成功率。
