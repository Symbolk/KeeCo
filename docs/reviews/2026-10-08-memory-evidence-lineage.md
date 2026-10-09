# 跨 Run 记忆副本的来源链

接续独立模型输入检查，覆盖设计文档的授权回源、派生来源与最终采用。本轮使可验证的跨 Run 记忆回读副本可以正常使用；未提供来源失效后的自动重新组装。

## 实现边界

SessionEvidenceReader 新增服务端 `readDependency`。调用方提供 Run / call 定位，读取者仍使用当前 Run 的密封身份、Session 和历史可见起点。按现有普通 / 原生条目 ID 读取元数据，先验证当前成员与条目访问，再读原 trace，并重新执行完整的条目指纹、来源与权限检查。源调用可以不在当前选取的快照中，但必须仍在同一 Session 内可访问；副本的可见性不能替代原条目的可见性。

`authorizeMemoryCopy` 在 execution-plane 领域层追溯：

- `agent.result`：验证副本 trace 与原 Run canonical 账本一致，使用返回值中的 canonical source ID，而不是重新解释可能复用的 provider alias。重算所选 part 的完整摘要、编码、UTF-16 范围、正文、总长度和下一页位置；读取原始 memory.read 条目并复核当前记忆材料。
- `session.evidence.read`：原 Run 的密封快照必须能唯一解析当时的 reference/digest；对当前可访问的原条目重新授权，比较完整事实，再核对副本的 receipt/arguments 分页。允许经更早的回读副本继续追到原始记忆。
- 来源链每次读取重新验证，没有跨请求授权缓存。检测循环，最多 8 层副本，超过时明确拒绝，不能把部分链当作完整证据。结束前重新比较原 Run 的身份/绑定/快照，以及副本和原始账本。
- 当前支持同一用户、同一 Session、同一 tenant/workspace 的已验证来源链。原 Run principal 必须与其 binding、资源范围一致；不借历史副本扩大到其他用户或 Session。

API 和 worker 使用同一领域路由，原始记忆与副本都接入 SessionEvidenceReader。输入检查器对普通工具对和原生历史容器使用这条链；当前 Run 中从历史回读得到的副本也复核其历史来源。Office 等非记忆来源保留原有领域职责，不因为本轮改变其回读权限。

当前 Run 的 `session.evidence.read` 副本与历史副本共用分页证明：除来源权限外，还检查 reference/digest 唯一解析、完整授权证据相等、所选正文/参数、内容摘要、范围单位、偏移、长度与下一页位置。即使模型输入与副本账本彼此一致，副本不能夹带原来源中不存在的正文。校验不修改已保存回执。

## 原生格式与原文

原生回执保留 `value` 和渲染 `content`；新增检查同时验证值与渲染文本。PG JSONB 会改变对象键顺序，因此校验使用结构等价并要求渲染文本为无重复键的 JSON.stringify 形式，允许键顺序差异，拒绝额外未验证文本。普通回执保持既有 `{text}` 形式。原始账本和返回的历史文本不被重新序列化或截断。

JSON 解析失败返回固定错误标识，避免把未授权正文片段拼入解析器诊断。没有新模型调用、记忆写入或 OpenViking 依赖，也不宣称 Token 节省。

## 验证

新增单元覆盖普通/原生、result/arguments、原文不在当前选取快照、两层跨 Run 回读链、当前成员撤销、原条目历史范围、版本/内容变化、来源删除、身份范围漂移、分页内容/摘要/编码/长度不匹配、并发条目/账本变化、取消、循环和深度上限，以及不泄露正文的错误信息。

新增真实 PG 验证使用 PgRunStore、PgSessionStore、PgSessionModelMessages、PgRunLedgerPort 和 SessionEvidenceReader 两种账本格式，验证 JSONB 顺序差异及撤权；记忆 Provider 使用替换端口 fixture。测试在随机隔离 schema 运行并清理，未修改共享库迁移历史。未发送真实模型请求。

相关回归 14 个文件、211 项通过，覆盖当前 Run 分页副本通过历史副本追到原文的普通/原生与正文/参数组合。后端构建、工具 TypeScript、相关 lint、格式和 diff 检查通过。

## 本地运行验证

API PID 71773 的父进程为现有 watch 55730，工作目录为当前 KeeCo 工作区；8080 `/health/live` 返回 alive，首页包含 `/@vite/client`。已登录本地 Chrome 的记忆工作台显示当前账号 zhpeng、暂无记忆连接、0 条记录，页面正常。浏览器验证属于页面冒烟检查，来源撤权验证由上述自动化测试覆盖，不作为真实模型端到端证明。本轮未修改本地运行配置。

## 后续

- 来源失效后仍拒绝旧输入；受控重新组装和恢复体验尚未完成。
- 任意自由文本、旧摘要、无法解析的旧 trace、已被上游选择移除后仅剩答案文本的完整派生依赖，尚未由这条结构化链覆盖。
- 跨用户/跨 Session 的共享派生授权、完整工作状态、Workbench/OpenViking 自动检索采用和成本/质量评测仍待实施。当前实现不等于全领域撤销或总设计验收完成。
