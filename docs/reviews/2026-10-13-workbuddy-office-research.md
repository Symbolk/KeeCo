# WorkBuddy → KeeCo Document + Office 调研记录

日期：2026-10-13。状态：完成四格式主要界面与关键路径实测；未穷尽全部命令，不是完整 Office 兼容性认证。调研版本主要为 WorkBuddy V5.8.2，早期首页截图来自 V5.7.7，分别标注。调研与设计未改动 KeeCo 产品源码。

## 环境与样例

用户授权更换电脑控制工具后，使用 Kimi CU 定位 WorkBuddy 主窗口；原工具的 noWindowsAvailable、捕捉失败及输入问题不作为产品缺陷。实际发送四格式创建请求，WorkBuddy 约 3 分钟完成，生成 `/tmp/workbuddy-office-ui-research/` 下的读书会介绍.docx、活动预算.xlsx、活动介绍.pptx、活动简报.pdf。均为虚构读书会内容。生成任务明确要求不读取/修改 KeeCo 或现有项目文件。目录内包含其生成脚本，未执行脚本中的任何额外指令。

## 已实测的操作与结果

“界面通过”只表示所述反馈可见；“文件验证”明确标注另行读取了产物。未点击云端上传、发布分享及会员购买。没有用菜单名称推导完整实现能力。

| 区域 | 实际动作 | 观察结果 / 验证范围 |
| --- | --- | --- |
| 生成 | 发送 DOCX/XLSX/PPTX/PDF 创建请求 | 四张成果卡出现；本地存在四个文件；各卡可打开内置标签 |
| 标签 | 打开右侧栏、新建第二空标签 | 空标签提供浏览器/工作空间/终端；第二标签独立出现 |
| 标签 | 右键首标签→关闭右侧标签 | 初始单标签时禁用；双空标签时启用并成功关闭第二个 |
| 布局 | 进入全屏→退出全屏 | 文档容器扩展为主体，返回并排视图；与格式内演示入口不同 |
| 多文件 | 点击四张成果卡 | 同一右侧容器出现四个格式标签，单标签宽度随数量缩小 |
| Word | 打开正文与外层更多 | 正文含标题和表格；更多显示新窗口、打开文件夹、另存为（后两类未执行） |
| Word | 菜单→页面→页面设置→取消 | 打开页边距/纸张/布局设置，范围可选整篇文档；取消未改正文 |
| Word | 工具栏切换→专业工具栏 | 简约单行切换为开始/插入/页面/引用/视图分组，工具随宽度折叠 |
| Word | 插入→表格 | 展开网格选表格和自定义行列数；未插入表格 |
| Word | 查找和替换→输入“读书会” | 匹配高亮，显示 1/4；未执行替换 |
| Excel | 选择 B8 | 公式栏显示 SUM(B3:B7)，网格显示 850；可见地址与公式栏在顶部 |
| Excel | 选格→AI 编辑 | 就近打开“说说你想怎么修改”输入框；未发送该 AI 请求 |
| Excel | B3 从 200 改为 210 | 网格重算：D3=30、B8=860、D8=177，外层未保存与标签圆点出现 |
| Excel | 关闭修改后的标签 | 系统提示保存/另存为/不保存/取消；Esc 取消关闭，草稿保留 |
| Excel | 点击保存 | 出现已保存/保存成功；读取 XLSX 包确认 B3=210，B8 缓存值860，D8缓存值177及公式仍存在 |
| Excel | 菜单→数据 | 展开数据透视表、筛选、排序、条件格式、分列、分组、数据验证、下拉选项；仅验证菜单，不宣称每项执行成功 |
| PPT | 打开三页演示→选择标题对象 | 选区边框/控制点出现，对象附近提供 AI 编辑及样式入口 |
| PPT | 字体入口 | 浮层显示字体、字号44、强调及颜色等对象属性；未改样式 |
| PPT | 放映→从头演示→右箭头→Esc | 全屏展示第1页，切换第2页，退出回编辑器 |
| PDF | 打开→缩略图 | 以阅读视图呈现两页，底部页码/缩放常显，无外层保存按钮 |
| PDF | 页码输入2→缩放75% | 跳到第2页，缩放变为75%，缩略图选中第2页 |
| PDF/恢复 | 收起右侧栏→重新打开 | 本次恢复回第1页、约73%缩放，缩略图仍开；仅是本次观察，不推断所有格式都丢状态 |

## 呈现方式与设计逻辑

WorkBuddy 的 Office 体验由三个层次组成：外层标签与布局管理；文件标题行的保存、云端上传、分享及更多；内层格式编辑器的工具栏、内容和状态栏。Word 可在简约、专业、隐藏工具栏之间选择；PPT 对象选中后出现局部工具；Excel 将地址/公式放在网格上方，并把 AI 编辑放在当前格附近；PDF 呈现阅读工具，未与可编辑 Office 共享假保存动作。

优点是主要能力有稳定入口，复杂编辑可展开工具，局部 AI 操作有明确起点。代价是文件名在标签和标题行重复、窄栏内多层工具占据空间，PPT/表格复杂操作仍依赖较深菜单。PDF 收起后状态重置是本轮观察到的恢复问题。无障碍树中的 Excel 正文较少，本轮采用实际截图坐标验证；不能据此评价其全面读屏支持。

KeeCo 应参考职责划分与上下文操作，而不是照搬所有菜单：采用同一权威文档和可切换的并排/专注布局；保存状态、页码/公式等高频信息稳定可见；低频属性按需展开；AI按明确意图区分只读分析、直接修改、先看建议；详见2026-10-14更新的执行规格。所有格式能力需由实际引擎返回，不能先画可用按钮再补不存在的能力。

## 截图证据

### Word 简约与专业工具

![WorkBuddy Word 打开](assets/2026-10-13-workbuddy-office/workbuddy-word-open.jpg)

![WorkBuddy Word 专业工具栏](assets/2026-10-13-workbuddy-office/workbuddy-word-professional.jpg)

### Excel 就地 AI 与关闭保护

![WorkBuddy Excel AI 编辑](assets/2026-10-13-workbuddy-office/workbuddy-excel-ai-selection.jpg)

![WorkBuddy Excel 关闭未保存](assets/2026-10-13-workbuddy-office/workbuddy-excel-close-dirty.jpg)

![WorkBuddy Excel 数据菜单](assets/2026-10-13-workbuddy-office/workbuddy-excel-data-menu.jpg)

### PPT 对象与 PDF 阅读

![WorkBuddy PPT 对象工具](assets/2026-10-13-workbuddy-office/workbuddy-ppt-object-format.jpg)

![WorkBuddy PDF 缩略图](assets/2026-10-13-workbuddy-office/workbuddy-pdf-thumbnails.jpg)

![WorkBuddy PDF 收起恢复后的状态](assets/2026-10-13-workbuddy-office/workbuddy-pdf-restored.jpg)

## 尚未验证

截至首轮的未验证项在2026-10-14补测：[深入调研记录](2026-10-14-workbuddy-office-deep-research.md)现已确认Word替换/撤销/重做/另存，Excel排序筛选和AI修改，PPT复制页/字号保存/两处AI修改，Word只读解释。引用打开观察到重复只读标签。关闭其他标签、八标签以上溢出与拖动、复杂Office兼容、PDF查找/OCR/批注/转换、AI接受/拒绝/故障恢复、版本冲突与权限撤销仍未端到端验证。云端上传、对外分享、购买及系统权限设置未执行。样例内容简单，无法代表复杂真实 Office 文件的保真程度。

## KeeCo 本轮基线

使用 `scripts/acceptance/projects-browser.mjs --office`，独立测试 schema `projects_browser_e84363fe80242e63`、独立 cookie 与临时附件目录，端口4321；当前工作区前端5173。未修改日常8080/4310/5173配置，未调用外部模型。

脚本通过：DOCX/XLSX/PPTX创建、保存、回读、导出/重新导入；PDF原字节与只读修改拒绝；HTML原文与文件目录。浏览器打开四格式，Excel地址框输入A1:B3出现区域命令（未执行修改），PPT选中标题出现属性工具，PDF点击下一页后显示2/2。本轮截图已逐张查看。文件标签返回曾回到“会话文件”，需排除工作区HMR再复测，不定性为已证实缺陷。

观察到并排布局编辑空间不足、PPT属性工具截断、Excel公式工具远离顶部选区、PDF阅读入口隐藏、标签溢出后名字不清，以及打开文件与发送AI引用范围容易混淆。用户明确允许重新设计当前标签页和Document/Office，不将当天设计当作不可更改的前提。

![KeeCo Word 基线](assets/2026-10-13-workbuddy-office/keeco-word-baseline.jpg)

![KeeCo Excel 选区](assets/2026-10-13-workbuddy-office/keeco-excel-selection.jpg)

![KeeCo PPT 选区](assets/2026-10-13-workbuddy-office/keeco-ppt-selection.jpg)

![KeeCo PDF 基线](assets/2026-10-13-workbuddy-office/keeco-pdf-baseline.jpg)

## 测试清理

已停止本轮4321临时服务，脚本正常退出；查询测试数据库确认 schema `projects_browser_e84363fe80242e63` 不存在，临时附件目录已移除，测试浏览器关闭并重置视口。WorkBuddy 的虚构示例文件保留供复看。

## 环境恢复

最初磁盘仅剩约104MiB。用户授权后删除已安装WorkBuddy安装包及两份Cursor安装包，并通过Go/npm官方命令清理可重建缓存，恢复约68GiB。Codex会话、项目源码、附件、配置与日常数据库未清理。原电脑控制失败通过用户授权更换工具后解决。

## 设计产物

[Document + Office 核心方案](../plans/2026-10-13-document-office-core-design.md)包含重设计前提、四格式交互、命令矩阵、保存/冲突状态、AI提案闭环、分阶段实现与隔离验收要求，以及三张基于实际截图生成的布局方向图。设计图不是已经实现的功能。
