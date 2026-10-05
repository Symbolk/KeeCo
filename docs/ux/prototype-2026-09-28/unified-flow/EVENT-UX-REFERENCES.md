# 事件驱动的对话呈现：核对依据

当前完整工作场景的新增核对见 [WORK-SCENARIO.md](WORK-SCENARIO.md)：包含 DSL、工作流、GenUI、版本与交付策略。当前实现改为 work-model.js / work-scene.js / work-ui.js；下文保留基础交互的研究记录，旧样例范围说明不代表当前功能清单。

2026-09-29。已阅读下列官方源码/产品文档；未启动或端到端操作四个原版产品。本原型是这些已核对行为在 KeeCo 会话容器内的设计应用，不是原版 UI 复刻，也不是原版运行日志。

## 采用的具体行为

| 来源                                                                                                                                                                                                                                                             | 已核对事实                                                                 | 本次设计采用                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [Codex 流式控制器](https://github.com/openai/codex/blob/main/codex-rs/tui/src/streaming/controller.rs)、[commit tick](https://github.com/openai/codex/blob/main/codex-rs/tui/src/streaming/commit_tick.rs)                                                       | TUI 区分稳定内容和可变尾部，按队列压力调整输出                             | 只更新当前文本节点，积压时加快展示，结束不重复正文；没有把 TUI 实现声称为桌面源码                |
| [Codex 官方 Queue/Steer 说明](https://developers.openai.com/blog/mastering-codex-remote-for-engineering)                                                                                                                                                         | Queue 留待下一轮；Steer 修正正在执行的工作                                 | 中途补充有单独接收和应用反馈；当前完整场景还包含下一轮队列、移除与认领，不假定立即改写已运行工具 |
| [ZCode 滚动锚点](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/ui/src/v4/timelineScrollAnchor.ts)                                                                                                                      | 滚动意图独立于布局变化，回看历史时停止跟随                                 | 用户上滚不拉回；回到底部恢复跟随；工具展开和侧栏不会重建消息                                     |
| [ZCode ToolSummaryRow](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/ui/src/ToolCallBlocks/ToolSummaryRow.tsx)                                                                                                         | 摘要携带名称、来源、状态与展开入口                                         | 工具默认紧凑一行，来源/参数/输出就地展开                                                         |
| [DSH Chat 说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-chat/README.md)、[assistant 投影](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-chat/src/client/conversation-nodes/assistant.ts) | 稳定消息节点承接流式块和落定结果；调用在同一 callId 下经历准备、派发和结果 | 同一消息/工具只更新自己的 DOM，最终值替换增量聚合，不生成第二条回复；保留失败与重试关联          |
| [DSH Conversation assembly](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/conversation.md)                                                                                                                                         | 暂态与持久事件都按稳定身份投影，视图不另造历史                             | 本地样例源与投影器分开；事件检查能看到实际驱动画面的输入                                         |
| [OpenClaw WebChat](https://docs.openclaw.ai/web/webchat)、[Control UI Chat](https://docs.openclaw.ai/web/control-ui/chat)                                                                                                                                        | 展示投影与持久历史分工；停止可保留部分输出；附件按消息顺序出现             | 系统反馈与智能体正文区分；收到停止回执后才结束，已出现内容保留，产物有回执后出现                 |

以上用行为作参考，没有复制上述项目的源代码。主分支文档可能继续变化，ZCode 引用固定提交。

## 本地真实契约约束

- `packages/harness/src/runtime/types.ts` 的 StreamChunk：block-start、text-delta、reasoning-delta、tool-call-delta、block-end。block-end 是最终值。
- `packages/harness/src/runtime/session.ts`：user/message、assistant/message、tool/call、tool/result、turn/start/end。tool/call 只证明模型请求，不证明派发。
- `runtime/KEECO-CONTRACTS.md` 第 4–5 节：输入接纳、Session 接收、应用分开；回执结算、取消与外部效果未知分别处理。

样例中的 `ui/*` 是设计投影词汇，**尚未声称存在同名服务端 API**。接入时必须映射现有权威事件/查询；缺少观测就补后端能力，不在前端猜。样例 input/call/attempt 标识均为固定字面量，没有前端业务 UUID。

## 动效与状态规则

文字按收到的增量显示，使用帧合并与有上限的追赶；支持 reduced-motion。工具只在派发后转动，结果更新原行。技能读取和应用分别记录，插件作为实际工具来源展示，不虚构每轮重新连接。

整个运行期间不替换输入区。暂停只暂停演示时间；停止是会话控制请求，等待示例回执后保留部分内容。所有记录和展开项均保留。出现问题时原位置显示按钮，输入区只给定位入口。文件可以就地打开，不离开当前对话。

## 尚未接入的内容

真实模型/传输、数据库持久化、多窗口同步、断线恢复、任意自由输入和真实副作用均未接入。样例人物会自动操作，手动选择可提前回应并改变日期/授权结果；不会将随意输入偷偷变成预设任务。事件原始表只在可选侧栏检查，主区始终呈现自然对话。

## 2026-09-29 样式修订依据

主视觉以 [ZCode DESIGN.md](https://github.com/zai-org/ZCode/blob/main/DESIGN.md)、[styles.css](https://github.com/zai-org/ZCode/blob/main/packages/ui/src/styles.css) 和 [ToolSummaryRow](https://github.com/zai-org/ZCode/blob/main/packages/ui/src/ToolCallBlocks/ToolSummaryRow.tsx) 为参考，并只读查看了本机已打开的 ZCode 浅色界面。采用中性色表面、统一字号层级、轻边框、紧凑的可展开调用行和文件卡片。KeeCo 样例正文为 16px、操作 14px、辅助文案 12–13px，沿用桌面品牌和单一会话容器。

这轮未复制上游 CSS，也没有声称四个项目采用同一视觉系统。Codex/DSH/OpenClaw 仍是前文列出的交互行为参考；具体样式主要依据 ZCode 的公开规范与实际界面。失败摘要保持可见，参数和错误原文按需展开，减少日志块对正文的占用。

## 2026-09-29 融合到同一条对话主线

| 参考                          | 样例中的具体落点                                                           | 范围与取舍                                                                              |
| ----------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Codex 流式控制器              | 正文增量追赶、稳定消息节点、终值替换而非追加                               | 延续既有实现；仅参考公开 TUI 控制器，不声称桌面 UI 源码开放                             |
| DSH Chat 分组与引用预览       | 相邻过程节点形成可展开组；正文与最终产物在组外；技能说明可从已应用记录打开 | 默认全部展开，不用自动折叠掩盖用户要求的追踪；运行中工具文字轻扫光，reduced-motion 禁用 |
| ZCode ToolSummaryRow / DESIGN | 同一行表达动作、实际来源、状态；详情分清参数与结果                         | 统一中性色与字号，不引入额外模式和导航                                                  |
| OpenClaw Control UI Chat      | 过程折叠保留失败计数，原附件在右侧查看，停止的部分正文标明中断             | 不照搬子任务历史隐藏策略；所有已有追踪保留。不虚构排队、持久化和断线恢复实现            |

来源：[DSH Chat](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-chat/README.md)、[OpenClaw Chat](https://docs.openclaw.ai/web/control-ui/chat)。附件内容是与回放一致的静态样例，标有演示资料；不会读取任意本机文件或外部 URL。源附件、技能与生成产物复用右侧预览，用户主动打开的内容不被自动播放覆盖。

## 字号统一（当前覆盖前述字号记录）

主内容与常规控件统一 14px，辅助信息 12px，文档标题 20px，欢迎标题 24px。移动端输入保留 16px 的防缩放兼容例外。字号以共享 CSS token 管理；融合参考项目时不继承各自零散的字号。
