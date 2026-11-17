---
name: template-pptx
description: 把大纲写进已有演示模板的页面，全程保持模板版式。
metadata:
  version: 1.1.0
---

# 按模板生成 PPT

用户指定已有演示模板，或要从产品发布评审、包装提案、经营复盘等内容模板出稿时使用。模板的版式和页序是版面来源。不换主题，不新增版式。

模板示例不是用户事实。没有本周工作材料或指标时，在对应位置写清“待提供本周完成事项”“待提供指标及统计口径”，不要编造代码量、通过率、客户数据或已修复问题。用户说不要提问，也不能把虚构成果写成事实；交付为待补材料的草稿并指出缺口。只有用户明确要求示例时，才填注明“示例”的虚构内容。

## 何时使用

请求点名了模板，或用户的评审和决策任务与现有内容模板相符。没有模板、要从主题新建整套版式时，改用汇报型 PPT 或主题与模板引导。

## 流程

1. `listtemplates`，`kind` 为 `template`，`format` 为 `pptx`。核对验收结果并决定是否上线时选「产品发布评审」。选盒样、算首批成本时选「品牌包装提案」。核对季度收入、毛利并讨论经营调整时选「季度经营复盘」。用户点名其他模板时用那一条。用途为空时不要当成页面职责，以随后 `inspect` 到的标题和占位符为准。每页的 `placeholders` 是该版式的占位符类型。`capacity` 是这些占位符的实测行数和每行汉字数；页面自己的文本框已经有容量时用那一组。写入不要超过它。列表不存在时说明 Office 插件未启用，不要当成没有模板。
2. `create` 时传入选中的 `templateId`。不要同时指定另一套主题。
3. `inspect` 现有页面。大纲按这些页面来写：一页一个结论，标题对应该页职责。模板原有页面都保留，不删除。放不下的内容先写入同一职责的已有页；还要再写一页时，用 `duplicateSlide` 复制那一页，并接在它后面。不要 `insertSlide` 另起一套版式。
4. 发现并使用原生 `office.startgeneration` / `office.generatepage` 工具的完整参数契约。`startgeneration` 只传 `documentId` 和 `outline`：`outline` 含 `title`、`designMode: preserveTemplate`、`pages`；每页含 `title`、`purpose`、真实 `templateSlideId`，不传 layout。复制出来的页沿用被复制页的版式。不要 `applyTheme`、`rearrangeTheme`，不要改成 `newTheme`。
5. 按页 `generatepage`，把本页的示例标题、结论、署名与来源换成这次的材料。用 `transact` 的 `setTableCell` 逐格填写已有表格，用 `setChartData` 替换已有图表的分类、系列和数值。生成后 `inspect`，页数和标题必须与大纲一致。主题、母版、版式和表格样式部件的摘要必须与模板相同。超出 `estimatedMaxLines` 的文本框只缩短该框，再对该页 `render`。仍超出时不得 `export`。
6. 必须 `export` 后才交付，用文件名说明所用模板名称和页数。

每次 `generatepage` 都携带返回的 `generationId` 和从 1 开始的 `pageIndex`，顺序等待上一页成功。`plan` 只包含当前一页的 `slides`，不重复设置 theme/designMode。从 inspect 的真实元素填写 titleElementId/bodyElementId；只有标题的封面和结束页不传 bullets，不虚构 body 元素。正文页的 bullets 只写进实际存在的正文框。失败先核对已保存进度，重试同一个 pageIndex，不重新创建文档。

同一页有多个正文框（如已通过的验收与尚待复测的事项）时，用 `textBodies:[{elementId,paragraphs:[文字]}]` 逐框映射全部正文内容，不再传 bullets/bodyElementId。elementId 必须来自本页 inspect；标题仍用 title/titleElementId。不要把全部内容塞进第一个框而让其余框保留示例。最终 inspect 要检查所有正文框，包括明确写着示例的说明，以及未加标记的工单金额、盒样报价和验收数字。样稿中的摄影不适用时，替换为用户提供的相关图片或移除。

页面职责见 `references/pages.md`。
