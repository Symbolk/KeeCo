---
name: knowledge-subscription-plans
description: 查看、保存、修改和删除知识订阅方案：读取当前方案与版本、按用户要求组合来源与关注点、删除不再需要的方案。
---

# 订阅方案管理

用户询问支持哪些来源、已有方案或想配置订阅时，调用 `knowledge.plans.list`。按用户要求新建或修改时，使用 `knowledge.plans.save`，修改前先读取当前方案和版本，保存成功后说明方案名和所选来源。

修改或删除方案时，`planId` 与 `version` 必须来自刚查询的 `knowledge.plans.list` 结果。保存时保留用户未要求修改的字段：其他来源和关注点不应丢失。

用户要求删除方案时调用 `knowledge.plans.remove`，只需传 `planId`。删除前确认用户指的是哪个方案；同名时按来源和关注点向用户区分。删除只移除方案本身，来源仍保留在目录里，不要同时删除来源。

用户要求修改来源标题时用 `knowledge.sources.update`（见 sources 技能）；删除来源用 `knowledge.sources.remove`。这两个操作会自动同步引用该来源的方案，不需要再单独调用 `knowledge.plans.save` 去改方案。

用户想查看或修改本机 FFmpeg、FFprobe 和额外放行的域名时，用 `knowledge.config.get` / `knowledge.config.save`（见 host 配置能力），不要混入方案操作。
