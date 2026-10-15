# Document + Office Implementation Plan

**Goal:** 按原111项编号交付106项R0/R1及关联AI、FLOW、REL、UI验收；R2独立保留。

**Architecture:** 复用Document事务、Office格式引擎与Session执行面。权威身份、保存、候选、回执和恢复留在受信后端；视图与对话只持有授权引用。保留历史数据和旧身份读取，不原地重写历史。

**Tech Stack:** TypeScript、PostgreSQL、Cordis、React、Vite、现有OOXML/PDF引擎与Vitest。

状态：实施中，核心交付未完成。已读任务书、总表（含第10节）、CSV、AI/可靠性/UI/核心设计及四份WorkBuddy调研；旧协作方案统一提案规则被新三路径规则取代。既有未跟踪调研、营销及视频文件保持原样。

## 2026-10-15续接优先级

当前HEAD `7a4ea445f5d93c161a683ddbaafaf686effb7973`，第47批PDF选项UI已提交。整项核心仍0/106验收通过。优先按[总表第11节](2026-10-13-document-office-delivery-checklist.md#11-worktree审查整改与完整交付门禁2026-10-15)的15包推进：P0版本基线/部分取消/隐藏页；P1回归、台账、隔离验收及AI恢复撤销；P2格式、双侧协作、真实模型和完整交货。批次仅保留作历史，禁止据此计算完成率。

## 产品交付口径与当前优先级

用户明确要求：通过 KeeCo 插件得到与 WorkBuddy Office 同类的完整办公产品。插件需要提供可进入、可持续使用的 Office 工作台；具备文件目录、新建/导入、多标签、格式专属编辑/阅读界面、保存/导出及历史等人工功能，AI 在这些界面中协作。工具注册、模型调用、后端协议或单次文件计算通过，只能作为局部证据，不能替代产品交付。

开发顺序立即调整：先完成无企业、无模型的插件入口→工作台→新建/导入→人工编辑→保存→重开→导出闭环，再完善 Word/Excel/PPT/PDF 的 R0/R1 工具与多视图，随后验收 AI 三路径、任务恢复和模型端到端。基础可靠性与人工产品共同交付；2026-10-15确认的P0问题优先修复，AI恢复/撤销门禁不得推迟到所有格式界面结束。

第九批已接入“我的文件”的 DOCX/XLSX/PPTX/MD/TXT 人工新建入口及自动打开，五种保存与导出回读已在独立 TEST 验证。后续第10批已补新标签空态、插件产品入口和导入同名决策基础；四格式完整工具矩阵仍未整项验收，不据此将 F-02 或整个 Office 标为完成。

## 执行批次

1. **提交基础门禁**：`packages/office/src/service.ts`强制原文修改提供完整基线，并在锁内核验所有版本基线；取消/撤权在取得事务锁及实际写入前重验；无变化不制造内容版本。测试真实计算返回后的取消、锁等待、撤权和240→245→260交错。同步`useOfficeSession`所有人工写操作的基线。
2. **权威身份与操作记录**：`packages/document`为新建/导入分配持久UUIDv7及幂等别名映射，保留旧ID可读；提案使用后端UUIDv7。更新宿主密封协议及迁移，新增持久逻辑操作、恢复依据和回执查询；逐项验证重启及重复请求。
3. **草稿与三路径**：复用`useOfficeSession`与`collaboration-office`，区分只读快照、直接修改准备屏障与预览；逐引用授权，取消强制transact→propose转换；草稿序号和发送快照稳定。用FLOW-AT-01—08/19—21验收。
4. **人工格式闭环**：完善DOCX结构/样式/资源；XLSX计算、引用、类型、结构、数据与图表；PPT页面/对象/资源/备注；PDF搜索、OCR与可编辑衍生稿；真实转换和输出范围。每批使用有效文件保存、回读、包检查与渲染，保留未知内容。
5. **文件/视图/协作**：文件生命周期、历史对照、共享草稿的双视图、每对话独立请求草稿、焦点路由和范围导航；格式工具/状态栏按容器宽度展示，弹层走overlaySize。
6. **交货验收**：逐项核对106核心、32场景、42AI、24FLOW、10REL、30S与H-01—12。先个人无模型闭环，再真实模型与资源授权；分别报告协议替身、真实模型、文件/浏览器证据、性能与清理。

## 验证入口

Node 24：`/Users/zhpeng/.nvm/versions/node/v24.18.0/bin/node`。命令执行前把该目录加入PATH。

- 服务端：`npm run build:server`；定向领域测试：`node node_modules/vitest/vitest.mjs run tests/office/office-service.test.ts tests/document-transaction-fixes.test.ts`。
- 客户端：在`src/client`运行`node ../../node_modules/vitest/vitest.mjs run shared/agent/useOfficeSession.test.tsx --environment jsdom`；`npm run typecheck -w @keeco/client`。
- 真实HTTP/文件：`node scripts/acceptance/projects-browser.mjs --office --verify-office`。独立TEST临时schema、附件和cookie；退出确认cleaned。
- 浏览器：同入口去掉`--verify-office`，仅操作输出的隔离环境；SIGINT/SIGTERM结束后查schema、目录和监听端口已清理。日常8080→4310→5173始终保持当前工作区。

## 当前实施状态与缺口

- Office写入口已补显式基线的锁内版本/摘要、取消及动态授权准入；遗漏基线仍可写是OFFICE-FIX-01待修缺陷；完整任务租约与已提交待验证/失败的持久状态仍未交付。
- 新文档/提案/操作使用后端UUIDv7，导入别名有持久映射；历史引用保留，完整历史与统一账号作者映射仍待验收。
- Session逐引用三意图、同步冻结、整批准备、受信草稿快照及来源只读查看已局部验证；快照任务保留/释放、结构定位、历史模型输入、自然语言意图和真实模型仍待验收。
- 账号级共享编辑控制器与关闭恢复已局部验证；跨浏览器协调、旧独立草稿比较/选择、资源级撤权和四格式双视图/双组布局矩阵仍待交付。
- 持久内容操作、只读原回执、文本及原生独立范围逆操作、选择撤销与整稿恢复已实施；共享定义引用迁移、结构移动、有效逆向链、多文件逐项补偿、全历史分页及完整格式矩阵仍待交付。
- XLSX样式/排序筛选/图表及三格式PDF导出选项已有局部实现；最低函数集、四格式完整R1矩阵、PDF OCR/可编辑转换继续推进；不能用当前局部保存/回读/逆操作证明整项完成。

每项实施映射和状态在关联台账记录；任何局部测试通过不自动将整个顶层功能标为已验收。
