# 外部智能体共享记忆试接

日期：2026-10-28。范围：桌面受信宿主的本地任务。此轮交付记忆协作试接，首页运行信息扩展、A2A 任务委派和任意外部原生会话互操作不在本轮完成范围。

## 用户路径

在 KeeCo 共享会话中选择支持的外部智能体，要求读取个人记忆或当前项目记忆。确认面板展示智能体、范围、完整正文及数据将交给外部模型的影响；批准后才向对端返回内容。同一任务、同一范围和同一版本可复用读取决定。更新前必须读取当前版本，修改前后全文通过现有审批面板核对；批准后由现有记忆 owner 保存。另一获准任务随后读取同一权威记忆，不建立第二份共享库。

当前连接范围：

- Codex：正式 App Server 接入，经任务级 HTTP MCP 提供记忆工具。
- Claude Code：明确配置 API Key 的连接采用正式 `--bare --restricted` 与结构化 print 接口；只装配本轮受信 MCP。OAuth 继续保留 safe-mode 路径，此模式不支持本轮 MCP 记忆工具，不静默放开配置加载限制。
- 未接入的外部智能体、对端私有记忆、企业记忆及在线 Web 不因本试接自动开放。

## 权威与执行

`external-agent-memory.ts` 是受信任务 broker：由原始任务解析账号、会话和记忆范围，外部输入仅接受 personal/project，不能指定账号、项目 ID 或会话 ID。它不会把任意外部请求伪装为用户请求；原生 delegated memory 拒绝策略不变，外部披露和修改必须另有绑定 external call 的具体授权。

每次操作复验当前 Run 状态、屏障、租约代次、封闭依赖摘要、主体、会话授权、能力授权、记忆插件及已派发的外部调用。授权等待后重新读取，内容或版本变化则原决定失效。回环 MCP 使用每次调用的随机认证令牌，随任务关闭；令牌通过子进程环境传入，不放入命令参数。

保存仍走自有 MemoryCommands 和 SqliteCoreMemory，传递 `expectedRevision`，最终 CAS 由存储 owner 原子执行。`requestKey` 是外部请求幂等标记，不是 KeeCo 实体 ID；命令关联至现有 external call。任务内同 key 同输入返回原回执，不重复保存；同 key 不同输入拒绝。结果文本不会被当成记忆写入凭据。

单次文档上限为 64 KiB，每次外部调用最多 100 次记忆操作，串行处理本调用的请求；跨任务修改由 CAS 处理。记忆文本标识为 reference，不能赋予身份、权限或变更任务约束。

## 验收与边界

- API 构建、客户端类型检查通过；全库 tests/scripts 类型检查仍有未改动文件的错误（desktop-companion-window、meeting-task、native-tool-visibility、session-default-plugins），未宣称全库检查通过。
- 后端相关测试 58 项通过，含连接、MCP 认证/关闭、字段拒绝、原生文件审批回归和记忆 owner 边界。
- 前端相关测试 59 项通过，覆盖审批内容、统一交互和工具名称呈现。
- `scripts/acceptance/external-agent-memory.mjs` 使用真实独立 KeeCo 宿主、SQLite、MCP 与浏览器，外部协议端明确为模拟端：Codex 读写、Claude 读取同一正文、拒绝披露、授权期间修改、CAS、重复请求、取消待写入、桌面与窄屏预览通过。独立库、附件和 cookie 随验收清理。
- `scripts/acceptance/external-agent-memory-runtime.mjs` 使用本机真实 Codex 0.164.0-alpha.11.1 和 Claude Code 2.1.311：真实运行时发起 MCP 读写成功。该项模型服务与记忆端口为确定性回环 fixture，不代表远端真实模型效果验收。
- 个人记忆的跨智能体闭环已端到端验收；项目范围复用现有 owner 约束，尚未完成跨运行时项目记忆端到端验收。
- 尚未执行用户日常记忆的真实模型任务，不复制原应用凭据或批量导入其私有记忆。未对外发布安装包。

证据保存在 `.local/external-agent-memory-acceptance/`，包含 report.json、runtime-report.json 及读取/修改界面截图；该目录为本机验收产物，不提交业务数据。
