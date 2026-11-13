---
name: theme-guide
description: 采用明确选择或已有默认；需要选择时先预览，再生成；换整套主题前先预览，单页改版式直接应用。
metadata:
  version: 1.1.2
---

# 主题与模板引导

用于还没选定主题或模板，以及之后要换主题、换版式、用品牌、存为模板或设为默认的请求。已指定模板文件时，按该模板生成，不换主题、不另选版式。

内容只用用户提供的事实。不要为了填满页面补写“经营平稳”“市场稳定”“效率提升”等无依据成果。缺数据写“待提供数据”；下一步的自拟安排标“建议”。换主题只调整呈现，不改变事实和决定状态。

## 何时使用

用户要从一句话做出演示、报告或表格，或要“换成更正式的风格”“用公司品牌色”“这页改成两栏”“把这组数字做成图表”“存为模板”“设为默认主题”。

## 流程

1. 从请求判断格式、受众、用途和篇幅。只问缺少且会改变结果的信息，最多一组选择题。请求里已经写明的不再问。
2. 先 `getdefaults`。用户点名的主题或模板优先于已保存的默认。没有新的样式要求时直接使用已保存的默认，不重复询问。普通 Word 文章没有默认主题时直接创建，后端应用通用文章样式；项目材料按 word-report 的项目材料参考选择对应内容模板。不要根据聊天内容猜测用户在做企业工作。
3. 仅在用户要挑选样式，或新演示/表格缺少合适默认时进行主题选择：`listthemes` 与 `listtemplates`。按 `references/scenes.md` 从当前用户真正可用的主题里推荐 2–3 个。演示文稿用用户的标题调用 `render`，只传 `theme` 和 `title`，不要传 `documentId`。返回的 `preview.attachmentId` 放进 `session.question` 选项：`{ "label": "商务汇报", "imageAttachmentId": "<preview.attachmentId>" }`。用户选中的是 label 文字。Word 和 Excel 在选定前没有页面图，选项只写 label。三种格式的随插件主题都有 `variants`。演示主题的检查结果会写出 ThemeTable 的边框，以及图表样式编号。这些由主题决定，不要改成另一套。用户点名其中一种配色时，label 写上主题名和配色名。企业模板只有 `listtemplates` 返回时才列入。进入本选择流程后，用户选定之前不要 `create`；已明确指定或可直接使用默认的任务不必进入选择流程。
4. 选定后 `create`。`theme` 用短标识 briefing、launch、defense、civic、studio、plain，不用目录 key 或 templateId；目录模板用 `template:{templateId}`。显式 `theme` 或 `template` 会覆盖默认。用户选了非默认配色时带上该 `variant`；没选配色或选的是 `default` 则不传。内容模板不能带 `variant`。然后按所选版式写大纲并逐页生成，生成规则沿用汇报、报告或数据表技能。全部页面渲染检查后才交付。
5. 新建演示时，create 后用 startgeneration 保存完整大纲，outline 包含 title、designMode:"newTheme"、明确选定的 theme、replaceExisting:true 和 pages（每页 title、purpose、layout）。逐页 generatepage 带返回的 generationId、从 1 开始的 pageIndex、plan:{slides:[{title,layout,bullets}]}。不混用手工 insertSlide 另建第二套页面；不反复切换版式来补正文。缺少表格或图表参数时先查 capabilities，不猜测 insertTable 字段。生成后核对实际页数、标题、数字并 render。
6. 整套调整先预览再写入。`render` 带 `baseVersion`、`baseDigest`、`slideId` 和 `commands`。`commands` 传命令数组。命令用 `rearrangeTheme`。绝对定位的旧页先在同一组预览命令里放 `convertLegacy`，再放 `rearrangeTheme`。它把 Title 和 Body N 收成占位符。预览和之后的 `transact` 回执都可能带 `allocatedIds`：`kept` 是没收成占位符的形状，`unmatched` 是留在页上、没有进新版式的形状。确认前把这些名字告诉用户。用户确认后，同样的命令放进 `transact`。换主题会拿掉上一套母版上的标志，确认后如需保留再 `applybrand`。页上已有的图表改用新主题的图表样式编号，分类、系列和数字保留。
7. 单页调整直接 `transact`：`setSlideLayout` 的 `layout` 只能是 cover、agenda、section、bullets、columns、comparison、picture、data、quote、end。文字留在页上，位置跟新版式走。回执里的 `allocatedIds.unmatched` 是新版式放不下的占位符，把名字告诉用户。“这页改成两栏”用 `columns`。“把这组数字做成图表”先把该页改成 `data`，再 `insertChart`，不要写位置和大小，图表会进数据版式的占位符。这两条放在同一组命令里，先换版式。写错了用 `undo`。
8. “用品牌色”先 `listbrands`。还没有套件、用户要保存时用 `savebrand`：`name` 用用户说的名称，`key` 用小写英文别名。`colors` 用 `#rrggbb`。只给一个字体名时，`fonts` 的 `majorLatin`、`majorEa`、`minorLatin`、`minorEa` 都写这个名字。标志必须是用户已授权的 PNG 或 JPEG，`attachmentId` 用那个附件；没有就不要编。颜色可以放进预览的 `setThemeColors`。用户确认后 `applybrand`。演示文稿的标志放到每一页母版。Word 的标志放到奇数页和偶数页页眉。Excel 的标志放到第一张工作表上，名称都是 BrandMark。再放一次只替换原来的标志。
9. “存为模板”用 `savetemplate`。用途标签留空，等用户确认后再填写。个人模板保存后本人可用；企业模板要确认后其他成员才能用。
10. “设为默认主题”或“设为默认品牌”用 `setdefaults`。`themeId` 用 `listthemes` 的 `templateId`，或随插件主题标识 `briefing`、`launch`、`defense`、`civic`、`studio`、`plain`。标识会用于之后新建的演示、Word 和 Excel。`brandId` 用 `listbrands` 的 `brandId`。空字符串清除该项。不要把一次对话里的选择写成默认，除非用户明确要求。
