# Office 生产基线复核与迁移边界

2026-09-19 只读核查旧仓 `TongminLAIC-AI-Platform/plugins/builtin/tool/keeco-office/`。本记录修正 2026-09-18 的 P14/P15 批五评估，不缩减 P14 的 16 工具、七种文档格式、原页面和数据保全目标。

## 生产实现事实

- `runtime/mcpserver/server.go` 注册工具描述，并经 Host 密封调用元数据、VerifyInvocation、Invoke/InvokeReviews 进入 `runtime/service.go`。这一生产入口是 Go，不能继续按 Python 服务或 Node `kernel/src/service.ts` 推导全部行为。
- `runtime/engine.go` 的 formatEngine 选择：PPTX 经 kernelEngine 调用嵌入的 JS；DOCX、XLSX、PDF 和 markdown/text/code 对应 Go 引擎。PDF 的能力限制以实际 Descriptor/操作拒绝规则为准，不能因 TS capabilities 文案含 available 就认为支持全格式编辑。
- `kernel/package.json` 明确命名 `@keeco/office-pptx-kernel`。可复用的 TS 计算内核服务于 PPTX；`kernel/src/index.ts` 导出打开、检查、命令应用、保真导出、compose、layout、render 等能力。
- `kernel/src/native.ts` 使用 Go 嵌入宿主提供的 nativeHash/nativeInflate/nativeAsset 全局函数；这些不是 Node 原生依赖。迁移须通过 KernelHost 显式注入受限能力，不能照搬缺少宿主的全局入口。
- `kernel/src/service.ts` 有独立 HTTP 服务，`session.ts` 有 OfficeSession/MemoryOfficeStore。收编计算内核不得一并引入第二份 Document 权威状态、监听端口或另一套服务生命周期。

## 修正后的实施顺序

1. **P14-5a：PPTX 计算内核收编。** 只迁移纯计算依赖闭包和必要类型，保留原实现与来源记录；沿用严格 TS、Node ESM `.js` 导入。审计 unicode-segmenter 等真实依赖并精确固定，根锁文件由 P00 协调。测试 ZIP/XML 边界、未知 OOXML 保留、原样导出摘要、稳定 ID、命令原子拒绝和渲染/资产行为。该批通过只证明 PPTX 内核切片。
2. **P14-5b：16 工具的业务编排与授权接线。** 以 Go runtime/service、invocation、review_scope、generation、proposal/undo/export 等生产实现及测试为行为参考，重写为 Node/TS；经现有 Document/制品与统一工具入口调用。版本、提案、审批、幂等、回执只有一个领域权威。Cordis 插件负责依赖和资源，业务账本负责恢复。
3. **P14-5c：多格式引擎。** DOCX/XLSX/PDF/文本类逐格式移植 Go 行为，保留权限收窄、格式特性及不支持操作的真实拒绝，不以模板生成器或纯 PPTX 能力替代。纯 Python 历史实现只能作为额外参考，不能作为唯一生产对拍依据。
4. **原页面和迁移验收。** 保持 `src/client` 不变；在已有工具与 Document 接口上逐项核对 inspect/render/提案/分页生成/撤销/导出。单独验证旧文档字节、版本、提案和协作回执迁移。没有代码落地及行为证据前，不关闭相应 P14/P22 条目。

第一方工具保留受信代码身份，但外部文档仍是不受信输入；CPU/解压/解析工作应有预算与受控执行策略。worker threads 可用于计算调度，不作为租户或恶意插件的安全边界。根 Context 和插件装配仍由应用 bootstrap 负责，不新增内核容器或第二个 Cordis runtime。
