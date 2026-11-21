---
name: appweave-mcp
description: 使用织语 AppWeave 完成网站行为采集、数据库结构探查与六层建模流水线（证据→数据库→语境→语义→技能→任务）。网站转 Skill 需要生成实现、校验、真实业务回放、收卷与导出；受阻时报告具体原因。
---

# 织语使用指南

织语由一份 Skill 和一个 MCP 服务组成。开始建模前，检查当前会话能否调用 `appweave_status`、`workspace_files` 和 `skill_execute`。

## 使用 KeeCo 当前会话的浏览器

用户要查看或调试已在 KeeCo 打开的页面时，先用会话工具 `browser.tabs` 列出当前浏览器资源的标签。如果目标标签未选中，用 `browser.act` 的 `switch_page` 切换到返回的目标引用，再调用 `browser.observe`、`browser.act` 或 `browser.read`。操作后重新观察页面确认结果。如果工具不可用，提示用户在同一会话打开浏览器并确认工具权限。不要从其他会话借用标签。

需要录制用于 03 层建模的请求时，使用下面的 MCP 录制流程。当前 MCP 只接收本会话由 `browser_launch` 建立的连接；KeeCo 标签的资源标识、截图和诊断记录均不能作为录制的 evidenceId。用户要求复用 KeeCo 已登录的标签时，说明这个限制，切换浏览器前告知用户可能需要重新登录。

## 完成标准

网站转可执行 Skill：录制有效证据 → 03 层生成并 collect → 05 层生成并校验 → 实际执行查询 → collect → skill_export。仅 prepare 成功、写出 SKILL.md 或导出成功均不证明业务可执行。无法完成时报告具体阻碍和已完成步骤，不宣称成功。

只做网站 API 查询时可从 03 直接进入 05。04 层依赖已定稿的数据库探查产物；没有数据库输入时跳过，不能把录制 evidenceId 当作 db ID。

## 第一步：状态检查

调用 `appweave_status`：确认四个后端服务在线（4/4）、工作区路径、CDP 连接、六层产物计数。返回的 `hints` 说明缺什么、下一步怎么做。服务不在线时先停止流水线操作并报告。

## 01 层 证据采集（二选一）

- **人工操作录制**（真实业务流推荐）：`browser_launch`（`visible=true`，登录态会持久化，首次需人工登录）→ `record_session {action:"start"}` → 用户在浏览器完整操作一遍 → `record_session {action:"stop"}` → 拿到 `evidenceId`。
- **Agent 代操作**：`browser_launch` → `record_session start` → `page_navigate`/`page_fill`/`page_click`/`page_wait` 逐步执行业务流 → `record_session stop`。多标签页用 `targetHint`（标题/URL 关键词）选定目标。

注意：`capture_page`（单页快照：截图+HTML+可访问性树）只作补充证据，**不能**作为 03 层建模输入——03 层只认 `record_session` 的 `evidenceId`（`action:"list"` 可查历史可用的 evidenceId）。

围绕用户要求的功能采集：每类目标查询取得成功请求、参数与响应证据后即可进入建模，不必穷举所有筛选组合。已有截图和 aria/HTML 足以确定目标时直接操作；长材料用关键词检索，避免反复猜文件偏移量。

后续浏览器工具显式传 `browser_launch` 返回的 `cdpPort`。先 start 录制，再导航或查询以触发请求。用 `capture_page` 返回的 aria/HTML 文件路径调用 `workspace_files(read)` 识别真实导航；长 HTML 用 `search` 查按钮文字或属性，避免猜偏移量。`page_click` 的 text 精确匹配可见交互控件，重名时使用标准 CSS selector（不支持 :has-text）。点击后检查 URL 或新内容。不要靠 page_wait 猜页面内容。stop 后 networkEventCount 为 0 则重新录制，不能拿空证据建模。只执行任务授权的操作；登录需要用户协助时明确报告。

## 02 层数据库结构探查

`db_browse` 确认库/schema → `db_probe`（`databases`、`sampleRows`、`profile:true`；幂等）→ 拿 `probeId` → `db_probe_status` 查进度 → `db_schema`/`db_profile`/`db_samples` 读取结构、画像与样例。

## 03–06 层 建模事务协议

统一流程：`layer_prepare {layer, params}` **一次调用即返回 txId、task_dir 与 prompt**（无需再取提示词）→ 按 prompt 在 task_dir 写产物 → `layer_task_package {layer, txId}` 查完成度（四色统计，全部有效才可收卷）→ `layer_collect {layer, txId}` 校验并发布。

- 层参数：03 需 `evidence[]`（录制 evidenceId）；04 需 `inputs{cm,db}`；05 需 `cm`；06 需 `sources[]` 或 `extra_inputs[]`。
- **04 层三轮双向收卷**：round=1 收实体到表 → round=2 收表到实体 → round=3 最终发布；每轮都要 collect。
- 会话中断后用 `layer_prompt` 重取（04 可指定 round）；确定放弃用 `layer_fail {layer, txId, reason}` 显式中止。

### KeeCo 材料与执行工具

`layer_prepare` 不会自动调用模型产出文件。本会话必须完成：

1. `workspace_files {action:"list",path:taskDir}`，逐层列出任务文件；用 `read` 读取 TASK.md、schema 和 inputs。read 的 nextOffset 非空时继续读取，不把第一页当完整文件。
2. 03 层按每页 schema 写 concepts.json；05 层逐项读取 operation-inventory、runtime-profile、inputs 和模板说明。通过 `workspace_files {action:"write",path:".../output/文件",text:"完整内容"}` 写产物。
   03 层的 `evidence_refs` 使用本页 `endpoints.jsonl` 的 `ref`（如 `E001`），不能填全局 `trace:...` ID。收卷后检查有效实体与操作数量；文件校验成功不代表所有概念被合并接受。
   较大的文件逐个生成并写入，避免一次模型响应携带多份长代码而超时。中断后先检查已有文件，从未完成的部分继续。
   小范围修复可用 `workspace_files {action:"replace",path:".../output/文件",query:"精确原文",text:"替换内容"}`，避免重写整份长文件。此操作替换全部精确匹配，先确认原文与返回的替换次数。
3. 使用 `workspace_files {action:"copy",source:".../templates/runtime",path:".../output/skill-id/runtime"}` 和同样方式复制 scripts；再写 skill.json、src/index.ts、业务实现、SKILL.md、coverage.json。不得省略实际实现，不能把未完成操作标成 implemented。
4. `skill_execute {action:"validate_task",path:taskDir}`，按错误修复后重试；`validate_skill` 的 path 为 output/skill-id。不要修改校验规则。
5. `skill_execute {action:"run_skill",path:".../output/skill-id",operation:"操作id",input:{}}` 执行授权的业务操作。工具通过 CLI 的 `--state-dir` 传入独立状态目录，在 `ctx.stateDir/config.json` 写入 `{ "cdpPort": 本次browser_launch端口 }`。浏览器实现从该文件读取端口，连接 `http://127.0.0.1:<cdpPort>`。`existing_session` 只说明复用登录态；具体认证方式须核对请求证据，Cookie 与页面内存储的 Bearer 令牌可能不同。秘密仅在浏览器内使用。检查业务信封、错误与实际数据，不能只凭退出码或 HTTP 200 宣称成功。
6. 全部目标操作有验证证据后 collect、导出；缺材料的操作明确 deferred 并报告限制。

`run_skill.input` 必须是 JSON 对象。执行结果的 `outcome` 保留业务状态和数据数量摘要；`stdoutTruncated=true` 时，完整脱敏输出保存在 `stdoutPath`，可用 `workspace_files read` 分页核对。不能对已经截断的 stdout 继续猜偏移量，也不能把 partial 当作全部取完。

材料路径仅限本安装工作区。不得读取宿主凭据或把 token 写进源码。从录制的接口材料确定方法、参数和响应；接口摘要不是可直接请求的 URL 时读取原始证据核对。浏览器登录态应在浏览器内使用。

## 05 层导出

`skill_export {txId, skill, dest}`：KeeCo 将该技能导出到本工作区 `exports/{skill}`；返回实际导出位置。保留任务产物与验证结果供后续检查。

## 辅助工具

`list_layers`（各层产物清单，可按层过滤）、`browser_list_pages`、`browser_screenshot`（快速预览，readOnly）。
