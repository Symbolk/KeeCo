# P14-5a 编码任务：PPTX 计算内核收编

请实际实现，不停在评估。先读 AGENTS、README、architecture、迁移 dispatch 和 `2026-09-19-office-baseline-review.md`。Codex 负责规划、架构审查和根依赖集成，你负责本切片代码和行为测试。

## 目标与文件所有权

以旧仓 `/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform/plugins/builtin/tool/keeco-office/kernel/src/index.ts` 的纯计算依赖闭包为来源，迁入 `packages/office-kernel/src/`，提供 Node/TypeScript 可构建的 PPTX 打开、检查、命令应用、原样导出、创建/compose、layout、SVG render。保留原领域算法和保真行为，不用简化模板生成器替代。

你只可修改 `packages/office-kernel/src/**`、`tests/office-kernel/**`、`docs/verification/P14-5a.md`。包 manifest/tsconfig 由 Codex 先提供；根 package-lock、根 references 由 Codex 登记，不自行 npm install 或更换根依赖。旧仓只读，不复制 node_modules、dist、配置、秘密或不相关历史文件。仓库无 HEAD，不 reset/clean/commit，不全仓格式化。Node 路径 `/Users/zhpeng/.nvm/versions/node/v24.18.0/bin`。

## 必须保持的架构边界

- 这是 PPTX 计算切片，不是 16 工具编排或全格式 Office。生产 Go 参考在 runtime/engine.go、kernel.go、service.go、mcpserver/server.go，禁止引入 Go/Python 运行依赖。
- 不迁入 kernel 的 service.ts、session.ts、CLI、独立 HTTP 端口、MemoryOfficeStore、OfficeSession、editor session Map 或 env/header 身份解析。Document 是唯一业务权威，后续才由 Cordis 插件接上统一调用入口；本批不改 app.ts、Document、agent-runtime/collaboration/agent-platform/model-gateway 或前端。
- native.ts 的 nativeHash/nativeInflate/nativeAsset 是 Go 注入的全局包装。改用显式 KernelHost，Node adapter 可用内置 crypto/zlib；asset 只消费调用方批准的字节映射，不接受文件路径/网络 URL。不得照搬 native capabilities 中其他格式 available 的宣称。
- 唯一已发现的第三方运行依赖 `unicode-segmenter/grapheme`，本批精确固定旧实测版 `unicode-segmenter@0.17.3`。render-font/metafile 是纯计算，不擅自新增原生依赖。
- 严格 TS、两空格、单引号、分号、Prettier、项目 ESM `.js` 相对导入。不能用全局 any、ts-nocheck 或降低根严格配置来让旧代码通过；必要的类型修复应保持语义。
- 外部 OOXML 是不受信输入。一方代码受信不等于文档输入可信；ZIP/XML/asset/输出预算应明确。Node inflate 必须在解压过程中设 maxOutputLength，不得先无限解压再比较大小。计算 worker 是负载控制手段，不是租户安全隔离。

## 必须验证的行为

1. 未修改导出整文件摘要相同；未知 OOXML、未修改 ZIP entry 原始字节保留。
2. 稳定 slide/element/paragraph ID；文本修改保留其他 run 格式；中文、组合字符、grapheme 边界。
3. 批命令非法操作整体拒绝且输入不变；成功输出可重新解析核对编辑语义；create/compose、notes、table、chart/theme、SVG render 依据旧核心和测试逐项保留。
4. ZIP 路径穿越、重复 entry、截断、CRC、压缩比、数量/大小限制；XML DTD/entity、深度、非法实体；缺失或未授权 asset 拒绝。负向测试验证实际拒绝，不能只查常量。
5. 旧核心限制含 10,000 ZIP entries、单 part 64 MiB、总展开 256 MiB、压缩比 100、XML 深度 64；旧 Go 宿主另有文档/输出/资产 20 MiB、控制输入 1 MiB、四并发、60 秒可中断和图片完整解码/像素限制。保留计算层预算，明确哪些宿主保护仍待正式接入阶段补齐；不可宣称自动继承。不要挂 API 提前暴露无预算的执行面。

使用明确的内存/独占临时目录测试，不读真实配置、不跑共享 PG、不调用真实模型、不跑 npm check/全量 Vitest。可跑 `node node_modules/typescript/bin/tsc -b packages/office-kernel`、`node node_modules/vitest/vitest.mjs run tests/office-kernel` 和定点 eslint/prettier。测试用源码相对导入或本包独立 dist，根 references 由 Codex 在源码就绪后接入。

交付 P14-5a 报告：来源文件及 SHA-256、迁入/剥离清单、包接口、实际命令与结果、未覆盖行为和后续 P14-5b/5c 接点。纯内核测试不证明产品持久化、PowerPoint/WPS 视觉认证、16 工具可用或多格式迁移完成。
