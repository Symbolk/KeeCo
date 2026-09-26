# 协作代码文档的 VS Code 开源基底评估（2026-09-24）

## 当前现场与源码

- 用户已登录的原 Chrome 协作 `01a0cf4c-fdb2-77cf-89e7-b7f08589adda` 中，`collaboration-calculator.ts` 是真实 Document `office-144b7907f0b83f9b8a2d6368ce025b528dc6c03f`，成果和原文工作区均显示 v3。97 个字符、6 行源码可以编辑、保存、重开，右侧协作调用详情仍可见。
- 原文区当前是 `src/client/shared/agent/OfficeSourceEditor.tsx` 的受控 `<textarea>`：有 Document 版本/摘要绑定、Unicode 标量与 CRLF 映射、精确源补丁、分窗读取、AI 选区引用、提案定位和保存冲突防护。这些是不能因替换编辑器而丢弃的业务合同。页面尚无线号、语法高亮、诊断、符号导航或多文件工作台。
- 现有前端已安装 `monaco-editor@0.54.0` 与 `@monaco-editor/react`；`OciConfigInjectionWorkspace.tsx` 在别的业务页面使用 Monaco，Vite 也已有 Monaco worker 的解析配置。因此单文件编辑器无需引入新的编辑器依赖或第二套前端。

## 可选路径

1. **现有协作原文区内接入 Monaco（建议的代码文档内核）**：只替换 `format=code` 的输入表面，Document 仍为版本、权限和内容的权威；Markdown/TXT 保持现状，直到各自的预览与编辑需求明确。可获得 VS Code 同源编辑内核的行号、括号、语法、查找及编辑辅助，且不改变 Cordis Office 的授权/执行边界。
2. **嵌入完整 Code - OSS Web 工作台**：适合多文件项目、资源树、语言服务器、搜索、终端和调试器等独立产品能力。它需要虚拟文件系统、扩展宿主、项目级权限、执行隔离与多文件事务；不是把当前 `textarea` 换成一个包即可完成，也不应绕过现有 Document 版本协议。
3. **保留 `textarea` 仅修样式**：风险最小，但无法提供用户要求的代码类核心编辑能力。

官方依据：[Monaco README](https://github.com/microsoft/monaco-editor/blob/main/README.md) 明确它由 VS Code 源码生成，也明确普通 VS Code 扩展不能直接在 Monaco 浏览器嵌入中运行；[Code - OSS README](https://github.com/microsoft/vscode/blob/main/README.md) 区分 MIT 开源仓库与 Visual Studio Code 产品发行版；[VS Code 源码分层说明](https://github.com/microsoft/vscode/wiki/Source-Code-Organization) 区分 `editor`、`workbench`、扩展 API 与宿主入口。

## Monaco 接入前的不可退让条件

- Monaco 模型的 URI 绑定 `documentId`、版本和原文窗口，不能把浏览器模型误当持久权威；切窗/刷新/提案切换时正确释放旧模型。
- Monaco 的 UTF-16 位置先映射到现有 `sourceTextSelection`，再映射到 Document 使用的 Unicode 标量位置；CRLF 原始字节及未改内容必须保留。不能把可视行列号直接提交给 Office。
- 所有保存仍走 `sourceWindowPatch` 与 `session.stage/save` 的版本和 digest 前置条件；冲突时保留草稿，不自动覆盖新版本。
- AI 选区引用、候选逐处定位/部分采纳、撤销重做、长文件分窗、键盘访问需要与原编辑器等价。只读/等待刷新状态不能靠 Monaco 的 UI 外观假装可写。
- 验收必须在同一真实 Chrome 协作中用既有 TypeScript Document 实际编辑、保存、重开、核对版本和成果预览；组件测试和构建只作补充。代码文档编辑不暗中执行、调试或授予插件权限。

本文件是现状与方案评估，不是“完整 VS Code 已集成”的声明，也不是已经获准的实现规格。项目级工作台的范围仍需单独确定。

## 单文件 Monaco 接入与 Chrome 现场复验

- 现已把 `format=code` 的原文输入表面接到仓库已有的 `monaco-editor@0.54.0` / `@monaco-editor/react`，其他原文格式仍走原 textarea。Monaco 只负责编辑、语法呈现和光标选区；Document 的原文窗口、版本/摘要、`sourceWindowPatch`、保存、撤销、AI 引用和长文件分窗仍在原会话链路中。模型按 Document ID/版本/窗口使用独立模型路径，切换窗口或版本时销毁旧模型。此接入没有引入项目级文件系统、VS Code 扩展宿主或代码执行能力。
- 在用户已登录 Chrome 原协作 `01a0d004-7769-750e-8621-2efb67a7fedb`，从「成果」打开真实代码 Document `scope-evidence.ts`。原工作区显示 Monaco 行号和 TypeScript 高亮；直接在编辑器实际新增 `export const monacoVerified = true;`，点击原 Document「保存」，UI 从 v2 到 v3、显示「已保存」。关闭并从成果重新打开，预览仍有三行原文和 v3；不是组件测试或脚本模拟。
- 在重开的 Monaco 中拖选第一行，状态栏精确显示「已选字符 1–42」，点击「引用选区」后协作引用卡显示 `CODE · 版本 3 · 仅引用范围`。真实 `collaboration.office/inspect` 调用 `01a0d03e-526c-7149-9683-3e4257c91908` 经 Chrome 单次授权成功。独立读取持久 `agent_calls.result`：版本 3、digest `994e2c41dd49a81cd2f12b1a6162beddee193264b6ca0e6e973f5d30c9897ffc`，`metadata={kind:"code",partial:true,startCharacter:0,endCharacter:42,text:"export const selectedEvidence = 'visible';"}`，没有第二、第三行。页面调用轨迹和最终答复与服务端回执一致。
- 这是 VS Code 同源的单文件**编辑器核心**，不是完整 Code - OSS。语言服务器诊断、跨文件符号、项目搜索、终端/调试器、扩展宿主及相应安全隔离仍未实现；原协作与文档前端的整体布局和样式问题也未因本项接入而消失。

## 同一协作的 PPTX 页面编辑与插件读取复验

- 在已登录 Chrome 的同一协作中，从「成果」打开真实 `Cordis Office 真实演示.pptx`（Document `office-686c3e96d898acf731885ab28372c3f92874252a`，初始 v2、两页）。双击第一页标题对象，在页面内将标题改为「真实插件接入 · Chrome 验证」；自动保存状态由「正在保存」变为「已保存」。关闭文档工作区后重新从成果打开，成果显示 v3，第一页新标题仍在，第二页仍为「回执核验」。这是 Chrome 交互和持久文档的复开检查，不是脚本夹具。
- 点击第一页「引用本页」，协作输入区显示 `PPTX · 版本 3 · 仅引用范围`。发送只读请求后，页面实际产生 `collaboration.office/inspect` 调用 `01a0d046-0978-77d4-8f26-5128f3ca9bef`；检查待授权参数仅含此 Document ID，批准仅本次调用。页面调用详情显示 `succeeded`、Document v3、digest `558a7c6c33fab5e4e3f5ff5bbbaf866c90fec484cf5dc6aa09f2ff31427fe1bc`、`keeco-office` 装载完成且释放已确认。最终模型回复也报告本次新标题「真实插件接入 · Chrome 验证」及 `metadata.partial=true`，并指出这与旧聊天历史中的原标题不同；没有向第二页写入。
- 当时对 XLSX 的检查结论是「尚未完整」：`FORMATS.xlsx.available=false`，协作选区授权与结果投影未接通。后续已经实现受限 XLSX 能力并在同一真实 Chrome 协作中逐步复验；最新证据和仍未完成的计算/格式能力见 [Cordis Office XLSX Chrome 现场验收](2026-09-24-cordis-office-xlsx-chrome.md)。PDF 仍标为不可用。
