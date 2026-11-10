# Cordis GenUI：ctx.genui

## 目标与选择

`ctx.genui` 是交互界面的业务所有者：发现模型可生成的协议，验证输入，持久化卡片，分发用户操作，恢复未完成动作，并向 Session 发布可展示的事件。应用商店新增与 Skill、Plugin 平级的 GenUI 分类。

本轮按用户补充要求，将既有 Session GenUI、A2UI、用户信息收集和授权确认交互迁到这一所有者，而不是在旧实现旁新增第二个目录。

考虑过三种方案：

| 方案                                                    | 取舍                                                     |
| ------------------------------------------------------- | -------------------------------------------------------- |
| 只增加目录，继续由 Session 实现 GenUI                   | 改动小，但无法满足统一所有权的要求                       |
| **独立 Cordis 服务，复用 Session 和执行账本的中立端口** | 本次选择；既集中界面逻辑，又保留现有权限、来源和恢复事实 |
| 插件直接提供 HTML/脚本/iframe                           | 引入新的代码执行、隔离和凭据边界，首版不采用             |

## 所有权

| 领域                                                          | 所有者                                                |
| ------------------------------------------------------------- | ----------------------------------------------------- |
| 协议元数据、精确版本、输入 schema、生成指导、示例             | `ctx.genui` / `packages/genui`                        |
| A2UI v0.9 校验、组件白名单、界面发布与读取                    | `ctx.genui`                                           |
| 卡片和动作意图存储、一次性动作令牌、revision 校验、重试与恢复 | `ctx.genui`，`PgGenuiStore` / `InMemoryGenuiStore`    |
| 提问、信息收集、许可响应的交互分发                            | `ctx.genui.interactions`                              |
| 会话成员、历史可见范围、输入来源、事件与消息投影              | Session，GenUI 在每次操作时读取这些事实               |
| 提问关联的任务依赖和后续输入事实                              | SessionDelegation；GenUI 通过端口调用，不复制任务账本 |
| 真正授权结果、请求摘要、审批有效期、待处理状态 CAS            | 执行账本；GenUI 转交经过身份校验的人类决定            |
| A2UI/图表/搜索卡、信息收集与授权确认的前端渲染                | `src/client/app/genui`                                |

`packages/session` 不再导出或实现原 `SessionSurfaces`、A2UI 校验器、GenUI 动作处理器和卡片存储。`GenuiSurfaces` 是新包内部的执行实现，运行进程统一通过 `ctx.genui` 使用。API、执行 worker 与 CLI 恢复通道均绑定该服务。

迁移保留 `session_surfaces`、`surface_action_executions` 的历史表名和数据，不重写旧 ID、动作令牌或历史组件。原 URL 作为显式兼容入口委托给同一 GenUI 所有者。已有 A2UI 固定为 v0.9，不自动升级为其它规范版本。

## 公共入口

```ts
ctx.genui.register(protocol); // 受信插件贡献；随调用插件的 Cordis scope 卸载
ctx.genui.list(); // 返回元数据副本，不暴露函数或凭据
ctx.genui.prepare({ protocol, version, data });
ctx.genui.publish(scope, actor, sessionId, prepared);
ctx.genui.get(scope, actor, surfaceId);
ctx.genui.act(scope, actor, surfaceId, request);
ctx.genui.recoverPending();
ctx.genui.interactions.ask(...args);
ctx.genui.interactions.answer(...args);
ctx.genui.interactions.answerBatch(...args);
ctx.genui.interactions.decidePermission(decision);
```

模型工具为 `genui.catalog`、`genui.publish`。历史 `session.surface.publish`、`session.prompt` 和 `session.question` 的工具入口保留，实际调用已进入 GenUI；它们不再拥有独立实现。

HTTP：

- `GET /api/v1/genui/protocols`
- `POST /api/v1/genui/sessions/:sessionId/surfaces`
- `GET /api/v1/genui/surfaces/:surfaceId`
- `POST /api/v1/genui/surfaces/:surfaceId/actions`
- `POST /api/v1/genui/sessions/:sessionId/questions/:questionId/answers`
- `POST /api/v1/genui/sessions/:sessionId/questions/answers`
- `POST /api/v1/genui/runs/:runId/permissions/:callId`

所有入口接入已有登录守卫。资源身份按具体会话、卡片或执行请求解析，不要求个人/企业空间切换。未经授权读取卡片与不存在卡片统一返回 404。

## 首批协议

| 协议                       | 生成方式                       | 交互                                                               |
| -------------------------- | ------------------------------ | ------------------------------------------------------------------ |
| `baidu.search@1.0.0`       | 模型生成 `query`               | 编辑搜索框，用户提交后打开百度                                     |
| `a2ui@0.9.0`               | 模型生成原始 A2UI JSONL        | 既有可信目录、数据绑定和本地控件；需要服务端动作时沿用显式动作准入 |
| `user.prompt@1.0.0`        | 模型生成单题及 2–5 个选项      | 选择、自由回答、跳过；只有用户提交才进入会话，不自动写记忆         |
| `permission.request@1.0.0` | 受信执行请求，禁止模型直接发布 | 展示真实操作范围和原因，人类批准/拒绝，回到原执行账本校验          |

### 百度一下

```json
{
  "protocol": "baidu.search",
  "version": "1.0.0",
  "data": { "query": "生成式 UI" }
}
```

输入必须是严格对象，`query` 为 0–500 字符，默认空字符串。未知字段、未知版本或未注册协议直接拒绝。受信编译器生成 `web_search` 白名单组件；模型不能指定 endpoint、HTML、脚本或自动提交。

前端固定使用 `GET https://www.baidu.com/s`，只提交 `wd` 搜索词，通过浏览器表单编码。搜索按钮在空白输入时不可用；新页隔离 opener，并使用 noreferrer。打开/恢复卡片不会搜索，也不会传递会话、个人资料或记忆。首版不抓取搜索结果、不模拟成功、不声称已执行百度检索。

商店整行进入详情，同一窗口保持分类导航。详情包含介绍、可操作预览、协议样例与信息；普通协议可通过“在会话中使用”带入生成请求，许可卡只显示“由待授权操作触发”。管理上传、来源治理与安装表单不进入浏览目录。

## 生命周期、版本与权限

协议键和版本是协议标识，不是实体 ID。新卡片默认由后端 `newEntityId()` 分配；模型工具卡片使用受信执行宿主已分配的 UUID v7 调用 ID 作为该调用的稳定卡片身份。前端不分配 UUID。

注册的 `protocol@version` 不允许原地覆盖。调用显式绑定版本；历史卡片保存编译后的组件和版本引用，协议卸载后仍能展示历史内容。卸载立即移除发现与新生成能力；卡片业务动作继续在服务端按当前权限、成员状态、revision、短期令牌与执行状态校验。新的动作令牌使用 32 字节密码学随机源，不再使用 UUID 拼接充当秘密。

未来商店安装支持固定版本或跟随最新生效版本，由后端为新任务解析到精确版本，已开始任务保留绑定。本轮仅交付精确版本注册与内置协议，不声称已完成社区安装、版本别名解析、权限撤销联动和第三方渲染器沙箱。

## Skill / Plugin / MCP / 社区扩展

- Skill：使用目录中的 schema 和指导生成协议参数，再调用 `genui.publish`。
- Cordis Plugin：依赖 `genui`，调用 `ctx.genui.register` 注册受信编译器；编译结果仍受组件白名单约束。
- MCP：后续受信适配器可将工具结构化输出映射为相同 `{ protocol, version, data }` 请求，重新经过发布者权限、来源和动作准入，不直接运行 MCP 返回的脚本。
- 社区/商店：后续提供协议 manifest、来源、版本、依赖、评测与安装记录；本轮目录展示真实已注册能力，不展示虚构安装数或不可用的安装按钮。

## 验证与资料

测试覆盖协议白名单、精确版本、插件卸载、历史卡片读取、真实模型工具账本调用（确定性模型替身）、动作重试与 revision 冲突、回答归属、审批摘要和有效期；前端覆盖 A2UI 数据绑定、用户提问与授权面板、百度表单固定地址及转义。数据库与浏览器验收使用独立测试数据库的临时 schema、附件目录及 cookie，结束清理。

2026-10-12 实测记录：

- `tsc -b apps/api apps/cli`、客户端类型检查和本次改动的定向 ESLint 通过。
- GenUI、市场路由、SessionTimeline 前端定向套件 121 项通过；另新增商店进入会话草稿与许可卡禁止模型生成的 2 项测试通过。
- 后端协议、模型工具账本、Session 动作、问题回答及许可 HTTP 入口定向测试通过；PostgreSQL 卡片动作套件 11 项通过。
- `node scripts/acceptance/genui-controls-browser.mjs --verify` 验证真实 API 登录守卫、4 个协议、UUID v7 卡片持久化、旧读取入口兼容、非法参数和伪造许可卡拒绝，完成后自动清理。
- 浏览器确认个人账号无需企业即可查看 GenUI 目录、编辑消息中的百度卡片、预览协议，并从商店进入带有自然语言草稿的 `/session`。未发送真实模型请求；模型到消息卡片的执行闭环由确定性模型替身测试覆盖。百度外部结果页未作加载成功断言。
- 截图保存在 `.local/genui-evidence/market-preview.jpg`、`session-card.jpg` 和 `session-draft.jpg`。全部本轮临时 schema 和附件目录已清理；本地 8080 页面验证为工作区 Vite 源码，GenUI API 未登录返回 401。

验收限制：全仓工具类型检查与边界检查仍报告其他模块问题，不能据此宣称全仓检查通过。浏览器验收期间，开发代理出现 `UND_ERR_SOCKET` 导致隔离服务退出；重启后完成了目录到会话草稿的验证，但该代理稳定性问题尚未确认解决，异常退出残留的隔离资源已单独清理。

2026-10-13 后续已修复代理取消生命周期，并完成实际商店生成、信息卡回答和许可批准/拒绝闭环；最新证据与日常环境的独立迁移阻塞见后续验收（历史引用：`2026-10-13-genui-proxy-loop.md`，原文件不随当前仓库分发）。

外部设计依据：[A2UI v0.9](https://a2ui.org/specification/v0.9-a2ui/) 与 [Catalogs](https://a2ui.org/concepts/catalogs/) 支持“模型产生声明数据，客户端掌握可信组件目录”的边界；百度表单参数依据[百度开发者中心的搜索 URL 参数说明](https://developer.baidu.com/article/detail.html?id=5327238)。这些参考不构成运行时远程加载依赖。
