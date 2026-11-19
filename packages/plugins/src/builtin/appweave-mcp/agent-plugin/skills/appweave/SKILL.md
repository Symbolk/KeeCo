---
name: appweave
description: 使用织语 AppWeave 完成网站行为采集、数据库结构探查与六层建模流水线（证据→数据库→语境→语义→技能→任务），并把生成的技能导出。任务以目标层 layer_collect 成功（或 skill_export 完成）为完成标准，之前不得结束回合。
---

# 织语 AppWeave MCP 使用指南

## 完成标准

任务 = 走到目标层的 `layer_collect` 成功发布（或 `skill_export` 完成）。工具返回缺口清单时补齐产物后重试 collect；环境异常按 hints 处理后继续。**不要在 collect 之前结束回合。**

## 第一步：状态检查

调用 `appweave_status`：确认四个后端服务在线（4/4）、工作区路径、CDP 连接、六层产物计数。返回的 `hints` 说明缺什么、下一步怎么做。服务不在线时先停止流水线操作并报告。

## 01 层 证据采集（二选一）

- **人工操作录制**（真实业务流推荐）：`browser_launch`（`visible=true`，登录态会持久化，首次需人工登录）→ `record_session {action:"start"}` → 用户在浏览器完整操作一遍 → `record_session {action:"stop"}` → 拿到 `evidenceId`。
- **Agent 代操作**：`browser_launch` → `record_session start` → `page_navigate`/`page_fill`/`page_click`/`page_wait` 逐步执行业务流 → `record_session stop`。多标签页用 `targetHint`（标题/URL 关键词）选定目标。

注意：`capture_page`（单页快照：截图+HTML+可访问性树）只作补充证据，**不能**作为 03 层建模输入——03 层只认 `record_session` 的 `evidenceId`（`action:"list"` 可查历史可用的 evidenceId）。

## 02 层数据库结构探查

`db_browse` 确认库/schema → `db_probe`（`databases`、`sampleRows`、`profile:true`；幂等）→ 拿 `probeId` → `db_probe_status` 查进度 → `db_schema`/`db_profile`/`db_samples` 读取结构、画像与样例。

## 03–06 层 建模事务协议

统一流程：`layer_prepare {layer, params}` **一次调用即返回 txId、task_dir 与 prompt**（无需再取提示词）→ 按 prompt 在 task_dir 写产物 → `layer_task_package {layer, txId}` 查完成度（四色统计，全部有效才可收卷）→ `layer_collect {layer, txId}` 校验并发布。

- 层参数：03 需 `evidence[]`（录制 evidenceId）；04 需 `inputs{cm,db}`；05 需 `cm`；06 需 `sources[]` 或 `extra_inputs[]`。
- **04 层三轮双向收卷**：round=1 收实体到表 → round=2 收表到实体 → round=3 最终发布；每轮都要 collect。
- 会话中断后用 `layer_prompt` 重取（04 可指定 round）；确定放弃用 `layer_fail {layer, txId, reason}` 显式中止。

## 05 层导出

`skill_export {txId, skill, dest}`：把该 05 层事务产出的技能目录导出到 `dest` 绝对路径（自包含、零依赖）。

## 辅助工具

`list_layers`（各层产物清单，可按层过滤）、`browser_list_pages`、`browser_screenshot`（快速预览，readOnly）。
