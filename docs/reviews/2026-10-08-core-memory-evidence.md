# CoreMemory 当前 Run 回执回读复核

对应设计文档 §6 授权回源、§11 可替换记忆边界及 §12 撤销验收。本轮修复显式 `agent.result` 路径，不代表全历史模型输入已经完成来源撤销。

## 行为

`memory.read` 的旧回执过去可以经 `agent.result` 直接返回，只对 Office 领域回执有来源复核。现在共享 NativeAgentTools 对每次记忆回读（包括参数页）调用 CoreMemory 领域授权器：

- 验证运行仍在 running、身份与绑定一致、tenant/workspace 一致。读取前后比较 Run 身份、绑定、Session/旧上下文引用、执行类型与租约代次；密封 Session 必须通过当前授权复核。
- 通过 `ResourceMemoryProvider` 和已有 `readAgentMemory` 读取当前授权集合，使用密封 Session，或复核旧外层运行的所有者后解析协作范围。独立运行不伪造 Session。
- 解析 legacy text 和 native `{text}` 两种回执；校验原文材料结构、来源和摘要，比较完整授权集合、版本与内容。同文不同版本也拒绝回读。旧无版本自由文本无法证明授权，明确拒绝。
- 回读期间重新读取 canonical ledger ID，拒绝账本删除或替换；再次检查来源和运行。每页独立复核，不以内容 digest 代替权限。
- 通过验证时直接返回账本中的原始字节表示，保留现有 UTF-16 分页及 digest 协议，不改写、截断或删除原始审计回执。缺少领域所有者或 canonical 账本端口时拒绝返回。

授权器依赖中立记忆端口，不依赖 OpenViking。共用 `RunEvidenceAuthorizer` 类型移至中立文件，Office 的原类型导出保持兼容。API 与 worker 已共用 NativeAgentTools 和动态 memory 绑定，本轮无需新增运行配置或数据库迁移。

## 验证

`vitest run tests/core-memory-evidence.test.ts tests/agent-memory-context.test.ts tests/native-agent-tools.test.ts tests/office-run-evidence.test.ts tests/core-memory.test.ts`：5 文件 100 项通过。

新增 31 项覆盖两种编码、超过旧截断点的原文、分页拼接、分页撤权、同文版本更新、内容/可见性/来源范围改变、来源缺失、Session 成员撤销、Run 变动、账本删除/替换、取消、缺少授权端口、非法回执及空集合。使用可替换 Provider fixture 验证回读协议，现有 CoreMemory 测试覆盖真实 PG 所有者行为；未新增真实模型请求。

后端构建、工具 TypeScript、相关 lint、格式和 diff 检查通过。现有 dev.ts/watch API 的 cwd 为当前 KeeCo 工作区；8080 页面有 `/@vite/client`，`/health/live` 返回 alive。本地 Chrome 刷新后显示已登录 zhpeng 的记忆工作台，0 条导入记录、暂无记忆连接。浏览器页面是运行冒烟检查，不是撤权场景的端到端证明；已有 React Router 与 Ant Design 弃用警告仍存在。

## 尚未完成

完整历史直接进入模型、跨 Run 历史证据和派生结果仍需统一来源授权与失效处理。当前检查不抹除已发出的模型输入，也不提供跨账本和来源库的原子事务。Workbench 自动检索采用的用途/受众授权、完整长期工作状态与跨组件评测继续按总设计推进；不宣称本轮降低 Token 或完成全设计。
