---
name: report-pptx
description: 先确定受众和每页结论，再按版式容量逐页生成汇报幻灯片，并在渲染检查后交付。
metadata:
  version: 1.1.0
---

# 汇报型 PPT

用于向明确受众汇报一件事。先写每页一个结论，再选版式，逐页 `generatepage`，全部渲染检查后才交付。

## 何时使用

用户要做汇报、路演、周报、季度回顾、答辩或发布演示，且没有指定已有模板文件。已有模板时保持模板，不换主题、不另选版式。

## 专项汇报

用户需要专项汇报时，先从内容模板选择对应格式的「专项汇报」（`builtin.office.template.special-report.docx` 或 `builtin.office.template.special-report.pptx`），`create` 后 `inspect` 获取实际对象。沿用既有页面、段落和表格修改，不从空白再生成。具体约束见 `references/special-report.md`。

## 流程

1. 从请求判断文件类型、受众、用途和篇幅。只问缺少且会改变结果的信息，最多一组选择题。已在请求里的不再问。
2. 先确定每页一个结论，再写大纲。一页只服务一个结论。
3. 按 `references/layouts.md` 为每页选版式，并遵守 `references/density.md` 的容量。放不下就拆页或改版式，不删内容。
4. `startgeneration` 后按页 `generatepage`。中断后先 `inspect` 已有进度，不重做已完成的页。
5. 全部页面生成后 `inspect` 全稿。最终页数必须等于大纲页数，且每一页标题都在大纲里。`create` 留下的起始页如果不是大纲中的一页，用 `deleteSlide` 删掉，不要保留成额外封面。
6. 对照 inspect 里每个文本框的 `estimatedMaxLines`。超出的只改这一页的版式或缩短该框，保留全部要点，再对该页 `render`。仍超出或有空页时不得 `export`。
7. 交付时用文件名和可读版本说明页数与标题。不在正文重复文档编号、摘要或部件名。

版式名称只能使用工具契约列出的值。写入计划示例见 `references/example-plan.json`。
