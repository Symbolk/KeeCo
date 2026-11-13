---
name: report-pptx
description: 先确定受众和每页结论，再按版式容量逐页生成汇报幻灯片，并在渲染检查后交付。
metadata:
  version: 1.1.3
---

# 汇报型 PPT

用于向明确受众汇报一件事。先写每页一个结论，再选版式，逐页 `generatepage`，全部渲染检查后才交付。

## 何时使用

用户要做汇报、路演、周报、季度回顾、答辩或发布演示，且没有指定已有模板文件。已有模板时保持模板，不换主题、不另选版式。

## 专项汇报

用户需要专项汇报时，先从内容模板选择对应格式的「专项汇报」（`builtin.office.template.special-report.docx` 或 `builtin.office.template.special-report.pptx`），`create` 后 `inspect` 获取实际对象。沿用既有页面、段落和表格修改，不从空白再生成。具体约束见 `references/special-report.md`。

用户明确指定主题时，create 必须传该主题的短标识（briefing、launch、defense、civic、studio、plain）；不要把目录 key 或 templateId 传给 theme。目录模板用 template:{templateId}。不能漏传后退回默认样式。 startgeneration 的 outline.theme 也须与用户选择一致，不能因未填字段而切回默认主题。

## 流程

1. 从请求判断文件类型、受众、用途和篇幅。只问缺少且会改变结果的信息，最多一组选择题。已在请求里的不再问。
2. 先确定每页一个结论，再写大纲。一页只服务一个结论。
   结论、指标和图表只能来自用户材料。缺数据时保留“待提供数据”及所需口径，不生成看似真实的经营数字、客户名称、满意度或已完成成果；不要提问也不代表允许编造。用户明确要求虚构演示时，才可使用注明“示例”的数据。下一步可提建议，但逐项标注“建议”，不写成已经批准的安排。
3. 按 `references/layouts.md` 为每页选版式，并遵守 `references/density.md` 的容量。放不下就拆页或改版式，不删内容。
4. 新设计明确用 `startgeneration(outline.designMode=newTheme)` 保存大纲；沿用模板时用 preserveTemplate 并指定实际 templateSlideId。拿到 generationId 后，每次 `generatepage` 都带同一个 documentId、generationId 和从 1 开始的 pageIndex，主题与设计模式继承大纲，不写入单页 plan。中断后先 `inspect` 已有进度，继续未完成页，不重新 create 或覆盖已完成页。
5. 全部页面生成后 `inspect` 全稿。最终页数必须等于大纲页数，且每一页标题都在大纲里。`create` 留下的起始页如果不是大纲中的一页，用 `deleteSlide` 删掉，不要保留成额外封面。
6. 对照 inspect 里每个文本框的 `estimatedMaxLines`。超出的只改这一页的版式或缩短该框，保留全部要点，再对该页 `render`。仍超出或有空页时不得 `export`。
7. 用户要求导出或交付文件时，检查完成后必须调用 `export`，拿到可下载附件再宣布交付完成。仅保存文档、更新计划或 render 预览都不等于导出。交付时用文件名、页数和完成情况说明结果。保存序号和摘要是内部并发校验值，逐页保存不代表新建一个用户版本。不在正文重复文档编号、摘要或部件名。

版式名称只能使用工具契约列出的值。写入计划示例见 `references/example-plan.json`。
