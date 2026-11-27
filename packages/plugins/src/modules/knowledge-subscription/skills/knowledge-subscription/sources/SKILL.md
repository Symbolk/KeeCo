---
name: knowledge-subscription-sources
description: 预览、添加、改名和删除知识订阅的自定义来源：栏目、RSS 或 Atom 网址先预览再添加，改名同步方案，删除时同步移除引用。
---

# 订阅来源管理

用户给出栏目网址、RSS 或 Atom 并要求添加来源时，先用 `knowledge.sources.preview` 读取样例。只在用户要求保存时用 `knowledge.sources.add` 添加，再用 `knowledge.plans.save` 按需组合来源。已有方案的其他来源和关注点应保留。

修改来源标题时用 `knowledge.sources.update`，传 `knowledge.plans.list` 返回的 `sourceId` 和新名称。改名会自动同步所有引用该来源的订阅方案，不需要再调用 `knowledge.plans.save`。

删除来源时用 `knowledge.sources.remove`，传 `sourceId`。删除会自动从引用它的所有方案中移除该来源；某方案失去全部来源时会连同方案一起删除，删除前要向用户说明这个后果。

修改来源网址不能用 `knowledge.sources.update`：先删除原来源，再对用户给的新网址调用 `knowledge.sources.preview` 预览，确认可读后用 `knowledge.sources.add` 重新添加。不要跳过预览直接添加。
