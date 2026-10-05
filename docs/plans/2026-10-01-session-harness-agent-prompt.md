# 研发执行提示词

请在 KeeCo 当前工作区继续完成研发，先完整阅读：

`docs/plans/2026-10-01-session-harness-skill-hub-execution-handoff.md`

按该方案及其引用的 US01—US14、Harness/Session 契约、UX 和验收矩阵，完成全部未完成项：统一 Session 与 Harness、全入口迁移、16类动态内容、真实事件驱动交互、多人参与/委托/审阅、DSL与代码辅助长任务、GenUI、文档与产物交付；采纳 Codex、DeepSeek Harness、ZCode、OpenClaw、HermesAgent 的有效实现机制，并参照邻接 community 实际接口，通过 `https://linkee.ac.cn` 完成 Skill Hub 查询、版本获取、技能使用与受控改进。

彻底退役 Assistant/Collaboration 产品与业务根，保留有用能力和合法协议/历史边界。固定复用 AgentInputComposer，不修改组件及其样式，不生成前端业务UUID。复用本地Cordis与现有唯一执行账本，保留当前共享工作区改动和不可变迁移，不重新造一套系统。

先核对源码，区分已写但未验证和确实缺失的实现。遵守仓库“先完成代码、用例和静态交接，再统一US14/K07/F08验证”的要求。所有状态只写入 `KEECO-RUNTIME-STATUS.md`，不能用文档、mock、永久拒绝原能力或skip代替完成。最终交付真实端到端、故障恢复及迁移证据；如实报告未验证、失败或受外部环境阻塞的项，不提前宣布完成。
