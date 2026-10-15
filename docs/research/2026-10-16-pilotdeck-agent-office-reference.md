# PilotDeck更新与智能体办公实现参考

核查日期：2026-10-16。用户要求重新拉取PilotDeck代码，作为接管KeeCo Office研发的参考。通过现有origin执行`git pull --ff-only origin main`成功，本地`main`从`6afe9c6d`快进到`689dc12cb06e023ced13a7cdb2aa814737453bb8`，新增38个提交；拉取前后工作区干净。

本地路径：`/Users/zhpeng/workspace/opensource/PilotDeck`。本次为固定提交的源码核查，未安装运行该应用，也未据此验证其所有功能质量。以下能力存在于更新后的源码，不表示都是这38个提交新增加的。

## 可以确认的实现分工

| 职责 | 源码事实 | 证据（相对PilotDeck根目录） |
| --- | --- | --- |
| 智能体生成与修改 | DOCX技能使用任务脚本、python-docx/lxml或局部OOXML编辑；PPT技能允许python-pptx、PptxGenJS等适合任务的库；先构建候选，再按任务核对和交付。不是先要求实现浏览器中的完整人工办公套件。技能中提及的可选库不等于全部已安装 | `skills/docx/SKILL.md`、`skills/docx/requirements.txt`、`skills/pptx/SKILL.md`、`skills/spreadsheets/SKILL.md` |
| DOCX预览 | 前端调用docx-preview的renderAsync，提供正文/区域引用、导航、搜索等预览交互 | `ui/src/components/code-editor/view/subcomponents/DocxBuiltinPreview.tsx` |
| XLSX预览 | 服务端ExcelJS读取；前端Univer及公式/渲染插件，提供单元格范围、值/公式快照、区域引用。组件明确调用setReadOnly，不能据其名称推断编辑保存已实现 | `ui/server/services/spreadsheetPreview.js`；`ui/src/components/code-editor/view/subcomponents/SpreadsheetInteractivePreview.tsx:415` |
| PPTX预览 | 使用@aiden0z/pptx-renderer，缩略图/页面呈现及截图区域引用；区域locatorQuality=visual，不等于原生对象可精确编辑 | `ui/src/components/code-editor/view/subcomponents/PptxBuiltinPreview.tsx` |
| PDF/兼容转换 | PDF.js阅读；LibreOffice为可选的兼容/打印预览路径，检测可用性、转换缓存与失败状态单独处理 | `ui/package.json`；`ui/server/services/officePreview.js` |
| 统一选区反馈 | ContentReference区分文本、单元格、图像区域，包含来源、可用修订信息、定位方式、位置与快照；预览发出引用事件，聊天输入收集并作为附件/上下文发送 | `ui/src/types/contentReference.ts`；`ui/src/components/chat/hooks/useChatComposerState.ts` |
| 真实文件成果 | FileArtifactCollector以工具报告和工作区变化识别created/updated，记录路径、大小、sha256及complete/incomplete；有并发重叠处理以减少错误归属 | `src/session/artifacts/FileArtifact.ts`、`FileArtifactCollector.ts` |

版本来源为本次checkout的`ui/package.json`：docx-preview 0.4.0、Univer 0.25.1、ExcelJS 4.4.0、PPTX renderer 1.2.4；它们是参考项目固定版本，不是KeeCo选型批准或对最新版的推荐。

## 与KeeCo当前主线的关键差异

KeeCo已经有Document身份/版本/权限、候选/回执以及session.office受信调用基础，但Office入口当前使用FilesWorkbench，FilePreviewContent明确传agentEditing=false，形成与SessionPage文档协作路径分离的人工文件入口。模型说明还残留“XLSX styling and sorting are not available”，与引擎的setRangeStyle/sortRange不一致。这是接管后要处理的实际断点。

值得采用的职责划分是“智能体处理真实文件、预览提供可引用反馈、宿主负责安全交付”，而不是照抄整套UI或用一个新的独立Office产品取代会话。前端人工编辑与Agent协作均为产品核心；可视化选择不自动成为写权限，预览器不承担其不具备的文件保存保真承诺。

## 接管后的决策边界

- 保留并核验KeeCo的Document权威身份、授权、版本准入、操作记录和Session执行面。任何库/技能产生的候选文件须经验证与既有版本提交，不能绕过宿主直接覆盖权威原件。
- 用户后续明确以底层Office能力建设为目标，不能采用“生成文件＋只读预览”作为目标架构。评估现有自研模块、可复用计算/渲染组件与受信内核的组合，但必须实现人工与Agent共享的真实编辑语义和原生文件保真；PilotDeck的只读预览方案仅是参考，不能替代该目标。
- 首个业务验证以用户任务为单位：资料输入→智能体生成真实产物→打开/选区引用→带版本的续改→可见结果→取消/撤销/恢复→下载回读。人工与智能体都在同一文档和执行记录上工作，不先排一个“人工Office完工”阶段。
- PilotDeck的前端随机引用ID、路径身份、修订信息和全局事件总线不直接复制。KeeCo继续遵守后端UUIDv7、权威documentId、对话/账号隔离、提交基线与资源授权；visual/approximate引用须明确不确定性，不能按相似文字猜写。
- PilotDeck根LICENSE为AGPL-3.0；本次仅研究职责与实现路径，没有复制其代码进KeeCo。任何后续代码复用需单独核对授权边界。

下一步工作在既有doc-office-dev进行；上述参考没有改变106项需求的验收状态，也不代表选用这些依赖即可完成产品。此前“先做PPT人工编辑样板”安排继续被用户的“智能体+办公”主线覆盖。
