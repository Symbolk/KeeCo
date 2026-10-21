# 外部智能体共享会话展示验收

日期：2026-10-21。范围：当前桌面宿主接入的八种外部智能体，共享会话的消息、工作步骤、工具活动与已捕获历史恢复。

## 实施

所有适配器经同一个展示发布器合并快照，先持久化再投影到已有 Session 消息、步骤及工具条目。提供方、会话、外部线程、轮次和条目共同限定快照；后端分配 UUID v7，前端只消费权威标识。过程文字和最终答复分开，收尾复用已存在的最终消息，避免 Run 结算再次显示同一答复。

| 提供方 | 消息与活动来源 | 工作步骤 |
| --- | --- | --- |
| Codex | App Server item 增量、完成回执、工具条目 | turn/plan/updated |
| Claude Code | 官方 print stream-json，开启部分消息；assistant 完整快照替换增量；tool_use/tool_result 归并 | TodoWrite 快照 |
| OpenCode | 消费 ACP 更新队列，保留消息及 tool_call/tool_call_update | ACP plan |
| ZCode | session/event 的 model.streaming、tool.updated；按会话和轮次过滤、按事件 ID 去重 | TodoWrite 与 session.updated 的 todos |
| WorkBuddy | 原生 ACP 消息、工具和计划；A2A 路径按任务快照更新产物 | ACP plan 或 TodoWrite |
| DeepSeek Harness | 原生 ACP 消息、工具与计划 | ACP plan |
| Hermes Agent | 原生 ACP 消息、工具与计划 | ACP plan |
| OpenClaw | A2A 产物／状态消息快照；CLI 续聊的终态回复；KeeCo 文件执行点实际观察 | 仅显示协议实际提供的信息，不虚构步骤 |

允许受限的步骤记录工具，保留现有文件审批、命令限制和资源授权。对端报告与 KeeCo 实际观察分别记录；某轮成功不会把未收到完成回执的工具或步骤自动标为成功。私有思考块不进入展示，工具输出有长度上限和截断标记。

共享界面不再将提供方写死为 Codex；复用现有回复、过程折叠、步骤和工具详情组件。历史重建读取所有提供方的持久快照，版本较旧的投影不能覆盖新状态。宿主重启后未确认的运行中活动恢复为未知；原生协议不能只读提供旧历史时，仍明确保留该能力边界。

## 验证方式

- 后端协议、连接、SQLite、发布器和投影测试：13 个文件共 202 项通过；包含八提供方相同外部引用不互相覆盖、不同会话／轮次隔离、重复事件、部分工具更新、迟到事件、断线／取消、投影失败后的持久数据及重启重建。
- 前端共享会话五个测试文件：191 项通过，包含八提供方的步骤／工具分组、最终回复去重及身份归属。
- `npm run build:server`、测试脚本类型检查、客户端类型检查及本次相关 ESLint。
- 浏览器独立验收：`node scripts/acceptance/codex-presentation.mjs` 与追加 `--claude-code`。当前工作区真实 API、独立 SQLite、附件、cookie、内存宿主密钥及 Chromium；外部协议程序为显式夹具，不调用真实模型。
- 两次浏览器验收均确认终态前可见工作步骤和工具、最终回复唯一、工具输出、刷新、宿主重启、390px 窄屏、未认证读取拒绝及无页面异常。报告均为 `passed=true`、`cleaned=true`。

报告与截图：`.local/codex-presentation-acceptance/`、`.local/claude-code-presentation-acceptance/`。临时数据库、附件和浏览器已清理；没有向日常库写入测试实体。日常服务仍由当前工作区 `scripts/dev.ts` 配合桌面宿主管理；8080 返回 Vite 页面，实际 `/health/ready` 为 SQLite ready。

## 验收边界

本次确认协议转换、共用持久化／恢复及界面行为，不能代替八个已安装应用连接真实模型的逐一端到端验收。浏览器完整链路覆盖 Codex 和 Claude Code；其它提供方由协议／连接夹具、真实隔离 SQLite 和共用组件测试覆盖。没有将构建通过标为真实模型验收。

只展示对端实际发出的公开内容。A2A 或 CLI 路径缺少内部 token、工具或计划事件时，不宣称可以还原其全部内部执行过程；OpenClaw 的文件活动仅限 KeeCo 掌握的资源执行点。新捕获的会话可刷新／重启恢复，不代表所有提供方接入前的原生私有历史均已导入。在线 Web 外部智能体执行、Windows 原生应用和安装包验收不在本次范围内。
