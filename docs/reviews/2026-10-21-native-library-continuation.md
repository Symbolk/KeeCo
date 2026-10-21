# 本机原生会话加载与续聊验收

日期：2026-10-21。范围：当前工作区 `test` 分支的桌面宿主能力与共享会话系统；开始前已 fetch 并 fast-forward 检查远端 test，当时无新增提交。保留工作区已有改动，未执行发布。

## 交付

DeepSeek Harness、OpenClaw、Hermes 的项目与会话通过 Cordis 目录插件导入，共享导航和会话保留来源标记。导入只建立账号所有的关联，不授予目录访问。打开原会话后，一次共享授权弹窗确认智能体与原目录；任务开始前重新验证来源、账号与目录，文件创建及修改经 KeeCo 精确内容审批。

弹窗合并重复说明，保留模型服务费用、目录范围、逐次修改审批及撤销入口；使用共享容量和文字按钮，补齐窄屏按钮布局。没有正文读取接口时显示“历史正文尚未在此显示，续聊时恢复原上下文”，不伪造历史。

| 智能体 | 本机验证版本 | 目录及续聊接口 |
| --- | --- | --- |
| DeepSeek Harness | 0.2.1-rc.2 | ACP initialize/session/list；按能力声明 session/resume，再 session/prompt |
| Hermes | 本地源码 0dbaf33f67 | ACP session/list、session/load、session/prompt |
| OpenClaw | 2026.10.5 | 正式 agents list / sessions --all-agents JSON；已有会话明确使用 agent --local --json，并指定 session-key 与 session-id |

OpenClaw 新任务保留 A2A；已有会话的 CLI 是明确选择的原生适配，回执标为 `openclaw-cli-local`。不将原生 key 冒充 A2A contextId，不接管已有 Gateway，不在 A2A 失败后暗中切换协议。续聊使用独立受限进程、官方插件工具及 KeeCo 文件代理；核对原生结果 sessionId 和当次新建目录中 agent_end 的 sessionKey、非空 runId、success。

Hermes 当前版本冷恢复会丢失命名提供方路由。仅在对端列出同一模型的命名提供方并发布 model 命令时，使用正式 `/model custom:<provider>:<model>` 重新绑定，确认成功回执后再提交用户任务。不修改原生源码，不换模型，不复制凭据，也不在推理失败后重放请求。

## 真实结果

先由安装的原生运行时建立会话并记住随机口令，关闭后再经 KeeCo 目录导入。续聊请求不包含口令值；成功条件同时要求同一原生引用、正确回忆口令、创建和修改分别审批、最终磁盘内容正确。模型服务为本机已有真实配置，未使用供应商模拟响应。

| 场景 | 结果 | 实际观察 |
| --- | --- | --- |
| 三者原生续聊与批准写入 | 通过 | 原上下文恢复；两次审批前文件均未变化，批准后最终为 `export const answer = 2;` |
| DSH 拒绝首次写入 | 通过 | 仅一次拒绝，文件未创建，原生完成回执 |
| OpenClaw 拒绝首次写入 | 通过 | 仅一次拒绝，文件未创建，原生完成回执 |
| OpenClaw 待审批时取消 | 通过 | KeeCo run canceled，审批收敛、旧审批不可继续批准、文件未创建；外部回执 unknown |
| Hermes 待审批时撤销目录 | 通过 | 撤销后审批不可继续批准、文件未创建；外部回执 unknown |

证据位于 `.local/external-agent-setup-live/tasks-{provider}-{scenario}.json`；三项正向报告及上述四项负向报告均无顶层 failure。取消/撤销没有对端完成确认，不能解释为对端全部活动停止。

开发中曾遇到 Hermes 恢复路由错误、OpenClaw 原生状态根与临时缓存/初始化权限失败，均未计为通过。OpenClaw 首次正向轮次虽完成写入，最终答复未包含口令，仍按失败处理；调整验收要求为“在最终回复中包含口令”后，真实同会话重跑通过，没有把口令值重新放入请求。

## 自动检查与界面

- 服务端增量构建、客户端类型检查通过。
- 原生连接、目录插件、OpenClaw 目录和原生协议测试：4 文件 30 项通过；目录版本元数据调整后另复验 OpenClaw 3 项。
- 共享授权弹窗、目录 UI、时间线：3 文件合计 71 项通过。
- 改动相关后端及验收脚本 ESLint 通过。
- 独立浏览器验收 7 种来源的加载、重复导入、UUID v7 关联、未授权提交阻止、共享弹窗批准/撤销及窄屏布局通过；目录读取 0 模型调用。最终 report 的 passed、cleaned 均为 true。截图在 `.local/external-agent-library/`。开发热更新期间曾有按钮等待超时，保留失败日志，最终稳定页面重跑通过。
- 日常 8080 ready 返回 SQLite；页面为当前 5173 Vite 开发源码，4310 API 和 Vite 工作目录仍为当前工作区。未切换发布快照或云端业务库。

## 清理与边界

本轮 KeeCo 数据库、附件、cookie、测试项目和 OpenClaw 会话库均隔离；宿主结束报告 cleaned=true。已移除本轮临时配置、失败启动残留及受控进程，保留原生登录。DSH/Hermes 的原生验收会话仍由各原生运行时保存；没有已验证的删除接口，因此未直接修改其私有数据库。

此轮实际运行验证为 macOS 本机桌面宿主。Windows/Linux、在线 Web 外部执行和三者完整历史正文投影未验收；后两者不是本轮新增能力。目录路径已不存在、模型未就绪或能力未声明时应明确阻止，不能另建会话冒充续聊。控制范围是 KeeCo 所持资源及本次受控进程，不能宣称管理外部运行时的全部行为。
