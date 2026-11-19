---
name: appweave
description: 使用织语 AppWeave 完成网站行为采集、数据库结构探查与六层建模流水线（证据→数据库→语境→语义→技能→任务）。适用于需要把业务系统转化为可复用技能的场景。
---

# 织语 AppWeave MCP 使用指南

## 第一步永远是状态检查

调用 `appweave_status` 确认环境：四个后端服务在线（4/4）、工作区路径、浏览器 CDP 连接、六层产物计数。返回的 hints 说明缺什么、下一步怎么做。服务不在线时不要继续流水线操作。

## 六层流水线

1. **01 证据采集**：`browser_launch` 启动受控浏览器 → `page_navigate`/`page_click`/`page_fill`/`page_wait` 操作页面 → `capture_page` 截图+HTML+可访问性树存档，`record_session` 记录网络与交互。
2. **02 数据库结构**：`db_probe` 提交连接（或预配置 `DB_SCHEMA_PROBE_DATABASE_URL`），`db_schema`/`db_profile`/`db_samples` 只读探查，`db_browse` 浏览结果。
3. **03-06 建模**：`layer_prepare` 开事务（03 语境 / 04 语义 / 05 技能 / 06 任务），`layer_prompt` 取提示词，`layer_task_package` 打包任务，模型产出后 `layer_collect` 回收定稿；失败用 `layer_fail` 显式终止。`list_layers` 查看各层产物。
4. **导出**：`skill_export` 把 05 层技能包导出到指定目录。

## 约定

- 每层是"prepare → 模型工作 → collect"事务；不确定时先 `appweave_status` 与 `list_layers`。
- 浏览器工具需要 CDP（`browser_launch` 会准备）；数据库工具需要连接串或服务端白名单。
- `layer_prompt` 返回的提示词是契约，产出须满足其结构再 collect。
