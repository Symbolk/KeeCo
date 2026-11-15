# 场景与主题

只推荐 `listthemes` 实际返回的主题。返回里的 `scenes` 与下表一致，演示主题另有 `layouts`。下表是推荐顺序，不是用户没选时的默认。

| 场景                     | 主题 id  | 名称     |
| ------------------------ | -------- | -------- |
| 周报、季度回顾、经营汇报 | briefing | 商务汇报 |
| 发布、路演               | launch   | 科技发布 |
| 答辩、论文、课题汇报     | defense  | 学术答辩 |
| 政务、公文配图、通知     | civic    | 政务     |
| 活动、创意提案           | studio   | 创意     |
| 内部草稿                 | plain    | 极简     |

用户说“更正式”时，从当前主题按 briefing、civic、defense、plain、launch、studio 这个顺序选更靠前且不同于当前的一套，并先给预览。

`listthemes` 里每个随插件主题（演示、Word、Excel）都带有 `variants`。演示主题另有 `layouts`。`create` 用 `variant` 只换颜色，版式或样式结构不变。`rearrangeTheme` 只用于演示文稿，也可以带同一主题的 `variant`。`default` 或不传是文件自带的配色。内容模板不能带 `variant`。旧的仅换色名称（如 business、tech）是这些变体的 `legacy`。用这些旧名称新建，会得到对应结构主题和该配色，不再生成另一套版式。已有的绝对定位文档仍可换色。

自由画布 canvas 适合按内容叠放矢量、文字与注释。跨角色交接用 swimlane：按发生次序写 2 至 6 个动作，同一角色复用一条泳道。

单页版式：封面 cover，目录 agenda，章节 section，条目 bullets，两栏 columns，对比 comparison，图片 picture，数据 data，引用 quote，结束 end，三步流程 steps，案例对照 case-study，决策与下一步 decision，条件分支 branch，分层架构 architecture，输入到交付 pipeline，反馈循环 cycle，图文证据 exhibit。一页一个结论。放不下就拆页，不删内容。
