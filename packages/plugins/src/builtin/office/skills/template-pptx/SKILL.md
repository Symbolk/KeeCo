---
name: template-pptx
description: 把大纲写进已有演示模板的页面，全程保持模板版式。
metadata:
  version: 1.0.1
---

# 按模板生成 PPT

用户指定了已有演示模板，或要按周报、路演这类内容模板出稿时使用。模板的版式和页序是版面来源。不换主题，不新增版式。

## 何时使用

请求里点名了模板，或要做周报、路演且应使用随插件提供的内容模板。没有模板、要从主题新建整套版式时，改用汇报型 PPT 或主题与模板引导。

## 流程

1. `listtemplates`，`kind` 为 `template`，`format` 为 `pptx`。周报用名称「周报」，路演用名称「路演」。用户点名其他模板时用那一条。用途为空时不要当成页面职责，以随后 `inspect` 到的标题和占位符为准。每页的 `placeholders` 是该版式的占位符类型。`capacity` 是这些占位符的实测行数和每行汉字数；页面自己的文本框已经有容量时用那一组。写入不要超过它。列表不存在时说明 Office 插件未启用，不要当成没有模板。
2. `create` 时传入选中的 `templateId`。不要同时指定另一套主题。
3. `inspect` 现有页面。大纲按这些页面来写：一页一个结论，标题对应该页职责。模板原有页面都保留，不删除。放不下的内容先写入同一职责的已有页；还要再写一页时，用 `duplicateSlide` 复制那一页，并接在它后面。不要 `insertSlide` 另起一套版式。
4. `startgeneration` 的 `designMode` 必须是 `preserveTemplate`。每一页都带该页的 `templateSlideId`。复制出来的页沿用被复制页的版式。不要 `applyTheme`、`rearrangeTheme`，不要改成 `newTheme`。
5. 按页 `generatepage`，只替换占位符文字。生成后 `inspect`，页数和标题必须与大纲一致。主题、母版、版式和表格样式部件的摘要必须与模板相同。超出 `estimatedMaxLines` 的文本框只缩短该框，再对该页 `render`。仍超出时不得 `export`。
6. 交付时用文件名说明所用模板名称和页数。

页面职责见 `references/pages.md`。
