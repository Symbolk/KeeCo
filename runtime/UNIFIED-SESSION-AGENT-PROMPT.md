# 可直接交给研发智能体的提示词

请以 `docs/plans/2026-09-29-harness-session-system-design.md` 为总入口，依据 `runtime/HARNESS-EXECUTION-CONTRACTS.md`、`runtime/UNIFIED-SESSION-CONTRACTS.md` 和 `runtime/UNIFIED-SESSION-UX.md`，按 `docs/plans/2026-09-29-unified-session-runtime-implementation.md` 的 US01—US14 完成 KeeCo Harness 与统一 Session 重构。以 `runtime/HARNESS-COMPLETENESS-MATRIX.md` 的 24 条 HC 场景和 `runtime/UNIFIED-SESSION-ACCEPTANCE.md` 的 93 条 US 场景共同验收。

目标：一个稳定的 Session 承载自然对话、长程任务及按需协作；Harness 完整负责装配、步骤准备、能力精确绑定、模型/工具治理、等待唤醒、恢复、结算与资源释放。UI 与受理/事件同步开发，一次发送、连续流式、可补充和停止、按需追踪调用、真实交付产物。不能只加 Session API；Assistant与Collaboration都必须从产品/业务领域退役，不只是“不新增模式”。旧AssistantSessionService、assistant_*业务写者、app/assistant、assistantApi/专用reducer和默认入口退役，全部业务直接使用Session。模型协议role="assistant"仅在协议/日志边界保留，不代表助手业务实体。用户明确不保留原始协作概念：最终不留Collaboration聚合/模式、独立ID根、outer-run、双成员权威或`@keeco/collaboration`生产依赖；有效能力迁入Session和既有执行/资源服务。`bindSession`/`SessionJoinMirror`不算完成，旧根和写路径须在US08—US11真正退役；保留必要历史映射与数据，不做全局字符串替换。

先按 Session 契约 §2.1 的16类动态内容统一清单核对完整范围，再落实契约 §12、UX §12 和 US-SC01—SC08：内容有效性与依赖、资源关联、可恢复界面、压缩/多模态证据、分支回收、失败尝试、当前工作投影。不能只新增字段而没有事件消费者、恢复和用户操作。

先核对最新工作区及 `runtime/FOUR-PROJECT-ADOPTION.md`、`runtime/DSH-CODEX-DEEP-REVIEW.md` 的固定来源与本地差异。保留正确的 PG 台账、输入证据、fence、回执和 Cordis 生命周期；整合已有安装服务、绑定和版本维护代码，不重复开发、不直接嵌入四套运行时。协作、代码、DSL、GenUI 共享准入和执行事实。

允许必要破坏式更新，但不丢失历史数据、权限、未决效果和产物，不覆盖其他任务，不在前端生成业务 UUID。先完成开发、用例和静态交接，再统一验证；不擅自删除存量、部署或重启现有服务。进度只记入 `KEECO-RUNTIME-STATUS.md`，明确区分设计、代码齐备、验证通过和实际 HA；不得用原型、模拟回执或历史通过记录宣称完成。
