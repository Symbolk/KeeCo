# Agent Memory 报告修复与验收

日期：2026-10-17。范围：原会话文档失败、长输出恢复、会话收藏入口移除，以及真实报告交付。

## 根因及处理

- 原创建调用把 compose 表格写成 `rows: 5, columns: 3`；该契约要求二维字符串数组。后续 compose 把 `replaceExisting` 放在参数顶层，而实际位置是 `plan.replaceExisting`。两次均在参数验证阶段失败，成功创建的文件只有标题。现已统一 Office 工具和协作能力的契约说明、提供准确示例与可纠正错误信息，并补充原始失败形状的回归测试。
- 原任务于 2026-10-06 遇到供应商 `provider_truncated`。这是真实截断，不是 UI 误报。当前模型网关已按原请求恢复截断输出，不执行残缺工具参数，累计重试用量，允许取消；本次复核其回归测试。普通调用不再自行注入输出 token 上限。长 Word 报告指导改为按完整章节保存并使用新版本回执继续，不再误用 PPTX 专用分步生成接口。
- 会话文件卡、消息操作、选区浮条、导航标记、顶部入口及协作标签页中的收藏操作与相关 hooks 已移除；旧收藏标签不再恢复。资料页已有收藏数据和全局来源跳转不受影响。
- Word 生成增加标题与下段同页、标题不拆行及孤行控制，解决标题孤立在页尾。
- 运行检查另发现 API 插件 profile 缺少 Browser / Computer 插件，导致当前工作区 API 启动失败；已补入 profile 并恢复服务。

## 真实报告交付

原会话 `01a1122b-8b3d-7150-bac7-f16f16645e75`，原文档 `office-c90f7915e64e3dfbe19090364ce99180f65ccdf2`。

在核验原会话成员与文档所有者匹配后，通过实际 OfficeService、版本 CAS、附件存储和文档版本传播保存第 5 版，保留前 4 版。没有直接修改数据库中的文档内容或伪造历史工具成功状态。

- 8 个正文章节，摘要及 11 条原始论文/官方资料引用，101 段，7,953 字符。
- 源文、保存回执、导出文件和截图位于 `.local/agent-memory-report/`。
- 导出文件 `Agent Memory 研究报告.docx` 为 37,348 字节。
- SHA-256：`876b201636c45d9be023c7d83eed84ddfeaa5b970a1e590f05c2f375e2847d37`。
- 从持久化版本重新读取并逐段比对全文；实际导出渲染为 9 页并逐页检查，保存版 9 张渲染图片与已检查预览逐字节一致。
- 在用户原有 localhost:5173 会话打开快照 v5，核对完整正文及引用。通过页面下载到 `~/Downloads/Agent Memory 研究报告 v5.docx`，浏览器显示完成，文件 SHA-256 与持久化导出一致。

本次报告由维护流程补写并通过生产文档服务保存；没有把它宣称为原失败模型任务自动重跑成功。供应商自身仍有输出限制，回归测试与分章指导不能承诺今后永不截断，也不能代替一次新的真实模型长任务验收。

## 代码与运行验证

- 后端：Office service、DOCX 格式、模型截断恢复、插件组合及快照，共 90 项测试通过。
- 前端：ArtifactCard、SessionTimeline、SessionNavigation、SessionTabs，共 68 项测试通过。
- API/CLI TypeScript 构建、客户端 TypeScript 检查、修改文件 ESLint、`git diff --check` 通过。
- API 进程工作目录为当前 KeeCo 工作区，8080 页面源码包含工作区 Vite 客户端；未切换服务快照或其他 checkout。
- 回归测试使用内存存储；本次真实报告是用户要求的业务内容，未在日常数据库写入测试 fixture。

验收截图：`.local/agent-memory-report/report-in-session.jpg`。原始 Office 调用证据：`.local/acceptance/agent-memory-office-evidence.json`。
