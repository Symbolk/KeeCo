# 模型上下文容量评估端口

接续 [ContextPack](./2026-10-08-context-pack-dispatch.md)，本轮为普通、Graph、原生 Harness 共用的模型网关增加容量评估。此交付提供可替换端口和实际调用接线，尚未安装生产 tokenizer，也没有启用猜测式裁剪。

## 职责与数据

`ContextModelCapacity` 从当次已授权目录绑定提取 model/route/protocol/upstream 与 context/output 容量，形成独立能力 digest。`ContextBudgetAssessment` 关联同一输入 digest，记录计数方法/版本/上下界、输出预留、可用输入容量、决定及原因。ContextPack 与预算使用同一个输入摘要函数，不重复计算字节分解。

`ContextTokenCounter` 是本地可替换端口，接收隔离的输入副本和模型能力，不接收身份、凭证、数据库或工具执行权。其契约要求覆盖供应商完整输入，包括协议开销、工具 schema 和所有模态；无法给出可靠上下界应返回 null。未实现远端计数，不默认授权将上下文发送到额外服务。

输出预留是宿主明确配置的容量规划值，与模型允许的最大输出、调用费用目标、供应商生成参数分别处理。没有预留时保持 null，不把目录最大输出或任意固定值假装成用户预期输出。现有供应商自主控制输出长度的行为保持，预留不映射为 `max_tokens`。

## 决定与执行

- `fits`：可靠计数上界加明确输出预留不超过已知容量，且预留未超过已知输出能力。此结论仅针对该规划，不承诺供应商未受限输出一定符合预留。
- `exceeded`：可靠计数下界加输出预留已经超限，或预留本身超出能力。没有预留时，输入下界本身超过上下文容量也能证明超限。
- `unknown`：缺少容量、计数、输出预留，或误差区间跨越容量边界。未知不等于可容纳；兼容路径继续发送完整输入，并保存未知原因。

每次 bound model 调用重新评估，不把前次预算当作新调用授权。可靠超限抛出明确错误，零模型 POST，不删任何消息。使用计数器前复核参考授权，计数期间支持取消、超时和输入变动检测；实际 POST 仍经过已有来源复核。计数器故障失败，不静默降级成未知。

生产默认未配置计数器与输出预留，故当前 trace 中为 unknown；尚不能依靠这项功能自动避免窗口超限，也不声称已节省 token。

## 追踪与验证

内部诊断回调跨包装层传递预算结果，包含流式调用。trace 的结束记录保存最终能力与评估；修复 PG upsert 未更新请求摘要的问题，使调用开始后取得的诊断能够落盘。实际 usage 仍由原有供应商计量处理，不使用评估值代替账单 tokens。

测试验证精确边界、误差区间、未知信息、非法计数、输入/能力摘要分别变化；本地 HTTP 测试验证确定超限零请求、容量调整后重新评估、预留不进入供应商协议、挂起计数可取消/超时。真实 API/worker + PG 测试逐次核对预算输入 digest 与 ContextPack，默认 unknown 不被误报为 fits。测试计数器是固定数值夹具，不是生产 tokenizer。

本轮最终联合回归 **9 文件、49 项通过**：`context-budget`、`dispatch-model-client`、`model-trace-timing`、`production-execution-wiring`、`context-pack`、`personal-memory-context`、`provider-stream-deadlines`、`v43-v50-model-provider-local-http`、`traces-writer-pg`。后端构建、工具/测试 TypeScript、涉及文件 ESLint、格式和 diff 检查通过；架构检查通过，仅保留既有 plugin-loader YAML/env 基线项。

## 剩余工作

按模型与协议接入经过验证的本地 tokenizer/计数实现，建立实际 usage 校准和缓存统计；使工作集策略消费容量报告并保留关键约束、工具配对与回源证据；区分容量规划与费用目标。完整 working-set、经验候选、派生依赖和共享记忆仍未交付。

本轮没有迁移或运行配置修改。共享数据库 0204 的维护授权问题仍独立待处理，运行页面尚未验收。
