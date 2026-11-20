---
name: knowledge-subscription
description: 获取近期科技新闻并将带来源的简报或视频交付到会话。
---

用户询问支持哪些来源、已有方案或想配置订阅时，调用 knowledge.plans.list。按用户要求新建或修改时，使用 knowledge.plans.save，修改前先读取当前方案和版本，保存成功后说明方案名和所选来源。

用户给出栏目网址、RSS 或 Atom 并要求添加来源时，先用 knowledge.sources.preview 读取样例。只在用户要求保存时用 knowledge.sources.add 添加，再用 knowledge.plans.save 按需组合来源。已有方案的其他来源和关注点应保留。

用 knowledge.brief 生成近期新闻简报。制作视频时，使用 knowledge.video 读取本会话已交付的简报。工具完成交付后，简短说明结果。
