# Agent 创建、能力绑定与调试检查

## 本轮修复

1. 创建/编辑改成单页平铺；Skill、插件、MCP、Workflow、Sandbox 和 A2A 均直接可见，不设折叠或“高级设置”。
2. A2A 原先仅按发布安装链投影，没有 Agent 自身开关。新增可选 `protocolPolicy.a2a`；发现、读卡和提交均检查明确开启，缺省拒绝。授权与发布安装检查继续保留。
3. 编辑名称、提示词原先会顺带按 sandbox 值重写 networkPolicy。现在独立保留网络策略。
4. 创建阶段工作流原先读租户级 localStorage，可能带入上次放弃的选择。现在使用本次创建的内存状态；既有 Agent 仍由后端关系为准，UI 明示立即保存。
5. 插件选择原先重建所有依赖，可能删除不可用旧项或静默更新其他项。现在保留既有绑定与内部执行摘要，不扩大操作权限。页面移除版本与升级操作。
6. 窄屏原先在隐藏列和抽屉重复挂载调试会话。现在同一时间只有一个调试面板；关闭窄屏抽屉保留其挂载。
7. 表单保存/发布校验空白名称；头像上传限制 2 MB；切换远端草稿版本同步表单；缺少模型时禁用调试并给出下一步。
8. 插件选择只接受带 Cordis 身份的条目。MCP 改用独立的 `/api/v1/agents/mcp-tools` 授权目录；绑定、移除及发布准备保留工具契约，协议连接记录不再被当成 Cordis 插件。
9. 授权模型目录缺少原生协议字段，造成选模型后无法发送。现在按后端已启用路由投影协议，前端保留该证据。
10. 顶部改为头像、明确标注的名称与简介；保存状态、调试、发布与保存位于固定底栏。保存与发布互斥，模型切换期间不提交配置。
11. 按最新要求删除旧共享 AgentPage、原生 Agent 调试适配、调试运行模块、旧预览面板及其专用测试和样式。工作区仍使用的样式单独保留为 AgentWorkspace.css。
12. 正式会话与调试共用 useSessionView、SessionComposerInput、SessionTimeline、InteractionDock、消息渲染和停止控制。删除瞬时模型调试组件，调试通过 Session 输入、事件与执行账本运行。
13. 后端单独创建仅本人可用的不可变草稿快照（24 小时有效），解析授权模型/技能并使用同一图执行器。系统提示词仍是 AgentSpec 配置，不需要变成插件。
14. 调试绑定显式使用 agentDebug，正式绑定继续使用已安装发布版本；二者不可互换，不存在正式调用失败后回退到草稿的路径。新快照不会写入 Agent、已保存草稿、发布版本、安装关系或默认模型配置。
15. Session 接纳阶段在会话行锁内校验首轮绑定：普通与调试会话不能混用，调试会话不能换绑其他 Agent。前端独立保存调试会话引用，不写普通会话偏好；调试记录不进入普通历史列表，刷新可恢复。
16. 共享时间线仅对与已提交消息完全相同的单 answer 图结果去重；不同内容或带其他结果字段的结构仍保留，不改变执行结果。

## 能力边界

Skill、Plugin/MCP、Workflow 与 Sandbox 使用已有契约；本轮没有新建另一套资源模型。独立账号连接器尚无 Agent 执行绑定链路，页面明确说明尚未支持，不提供无效开关。Agent 作为 MCP 服务发布尚未实现。

A2A 修改属于草稿版本，不是即时撤销开关：新版本发布并安装后生效。旧版本缺省关闭，已有 A2A 使用方需显式启用并更新安装版本。任务所有权检查不受此开关影响。

本轮补通了基于草稿快照的真实 Session 图执行链，模型与 Skill 使用运行器现有授权和版本校验。插件/MCP 绑定、关联工作流及 Sandbox 的草稿执行仍未完整接入：后端明确拒绝，不会忽略绑定并退化成纯模型请求。此能力边界不能表述为全能力调试已完成。

工作流绑定仍是独立的立即保存操作，未改成与 AgentSpec 原子提交。头像目前仅在浏览器本地保存。插件/工作流完整执行、独立 Sandbox 环境及企业策略仍需各自集成验收。

调试会话和快照是持久化记录，刷新恢复通过当前浏览器标签页的独立会话引用实现；新建调试会新建会话。当前没有调试历史管理页面。

## 最新验证记录（统一执行链）

- 后端 5 组 159 项通过：agent-session-debug、execution-binding-authority、execution-binding、graph-execution-binding、unified-session-admission。覆盖草稿不可变、本人/租户/过期/摘要校验、正式安装绑定不变、拒绝混用、普通历史不混入调试。
- 前端 8 组共 191 项通过（按唯一用例计）：SessionAgentDebugConversation、useSessionView、SessionTimeline、AgentDebugSession、AgentWorkbenchPage、sessionReducer、timelinePresentation、SessionPage。覆盖完整草稿引用、停止、拒绝保留输入、刷新恢复、普通会话行为及重复结果展示。
- API TypeScript 构建、客户端类型检查、修改核心文件定向 ESLint、git diff --check 通过。
- 使用 scripts/acceptance/agent-studio-browser.mjs 独立测试数据库 schema、附件目录与 cookie；本轮采用本地协议模拟模型，浏览器创建/保存 Agent，调试和普通会话各完成一次，执行账本均为 succeeded。
- PostgreSQL/API 实测：额外创建含不同提示词的快照，保存前后 Agent 草稿 spec/digest/version 完全相同；普通会话注入调试快照返回 403，调试会话提交普通输入返回 422，session_inputs 数量不变。
- 退出已确认删除本轮 schema 和附件目录，模拟模型共 3 次请求。
- 普通历史仅显示普通会话；调试刷新保留消息，重复 JSON 回复已去重。截图：assets/agent-studio/shared-session-debug.png。
- 此前真实 deepseek/deepseek-flash 验收属于已移除的瞬时模型路径，不作为本轮共享执行链的真实供应商验收证据。当前脚本仍可显式 --real-model 测试，最多 8 次/512 输出 tokens/45 秒；默认模拟模式最多 24 次。

## 本地运行限制

最终检查 8080 仍返回 502；最新代码在工作区的 5173 前端与隔离 4322 API 验证。现有 scripts/dev.ts 未切换到发布快照。先前检查显示日常数据库迁移被 runtime_owner_present 阻止，本轮没有终止其他运行方或绕过运行锁。不能将隔离验收通过表述为日常 8080 服务已恢复。
