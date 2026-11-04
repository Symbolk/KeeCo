# 五渠道收发、指令与 GenUI

## 范围

基于当前工作区的 ctx.credentials 补齐飞书、企业微信发送与钉钉 HTTP 机器人接收；维护微信与 Telegram 收发。按用户要求不修改现有消息加解密实现。飞书使用 JSON 2.0 卡片结构。

## 设计选择

采用统一消息协议和 provider adapter。单纯扩展 text 无法持久化卡片；在五个平台各实现一套完整 GenUI 会重复 Session 的权限、版本及动作逻辑。当前选择：结构化内容通过持久化 outbox，到 adapter 再转换；交互页面继续由已有 Session surface 承载。

- `ChannelInput` 区分文本和 `/command@target arguments`；命令识别在身份解析之后进入 ConversationStarter。`/run 内容` 提交任务，`/queue 内容` 使用原 Session 队列。其他指令保留原文交给会话，绝不默认当作 shell 命令。
- `ChannelContent` 支持 text、markdown、genui 与有 format 标识的原生 card。GenUI 携带 sessionId、surfaceId、dataRevision、title、summary、url。引用不是权限凭证；页面访问仍由现有 Session 权限控制。
- `ctx.channels.send(request)` 入队；`RunOutcome.content` 可随运行完成进入同一队列。`messageKey` 区分同一 run 的多张卡片，重复键不重发。
- 结构化 payload 带版本标记；历史纯文本（包括 JSON 字符串）仍按原文读取。不修改队列的加密机制。
- 飞书返回 message_id；迁移 `0202_channel_delivery_receipts.sql` 保存 provider_message_ids，发送尝试序号继续约束回执更新。
- 适配器不重试。明确拒绝可由队列重试；未知网络结果或分段发送中途失败不自动重发整条消息。

## 渠道能力

| 渠道     | 接收入口            | 文本/富内容输出                                                                             |
| -------- | ------------------- | ------------------------------------------------------------------------------------------- |
| 飞书     | 原消息事件 webhook  | 文本；JSON 2.0 Markdown/GenUI/原生卡片；原卡更新                                            |
| 企业微信 | 原应用回调          | 用户/应用群文本；用户 GenUI textcard，其他回退文本链接                                      |
| 钉钉     | HTTP 机器人 webhook | staff 单聊、cid 群聊；文本/Markdown；GenUI 回退文本链接                                     |
| 微信     | 原公众号回调        | 客服文本；富内容回退文本链接                                                                |
| Telegram | 原 webhook          | 私聊；启用 groupMentions 并配置 botOpenId 为机器人用户名后支持群内 @；文本与 GenUI URL 按钮 |

钉钉应配置 HTTP 接收模式，本次未实现 Stream 长连接。接收使用 senderStaffId 作为可回发的单聊地址，不将 encrypted senderId 冒充为 staffId。

## 飞书 JSON 2.0

默认卡片使用 `schema: "2.0"`、`body.elements`、`tag: "markdown"` 和按钮 `behaviors`。允许调用方提交 JSON 2.0 卡片，保留表格、图表、表单等新组件字段；本地验证 envelope、版本、尺寸及明显的 1.0 结构，完整组件语义由飞书校验。

```ts
await ctx.channels.send({
  actor: { tenantId, userId },
  collaborationId: sessionId,
  runId,
  provider: 'feishu',
  accountId: appId,
  providerConversation: `chat:${chatId}`,
  kind: 'final_reply',
  messageKey: `surface:${surfaceId}:${dataRevision}`,
  text: '分析结果',
  content: {
    type: 'card',
    format: 'feishu-card-2.0',
    fallbackText: '分析结果：请打开工作台查看',
    card: {
      schema: '2.0',
      config: { update_multi: true },
      body: { elements: [{ tag: 'markdown', content: '**分析完成**' }] }
    }
  }
});
```

`registry.sender('feishu').update({tenantId, provider, accountId, providerConversation, messageId, text, content})` 使用 PATCH 更新原消息卡片。直接调用 adapter.send 可获得 messageIds，outbox 路径将 ID 存储在数据库。更新入口当前是供可信宿主使用的发送器能力，尚不是带版本顺序控制的持久化更新队列。

原生按钮 callback、表单提交的业务动作路由、CardKit 流式卡片尚未实现。内置 GenUI 卡片通过 open_url 打开已有工作台，因此不会建立第二套权限或动作处理机制；capabilities 明确报告 nativeActions=false。会话生产方需显式提供结构化 content，本次不会将模型输出中的任意 JSON 自动解释成卡片。

## 验证与部署

测试覆盖五插件的真实 Cordis 凭证注入、凭证轮换、钉钉 HTTP 入站至身份/指令归一化、各平台发送协议、JSON 2.0 发送/更新、跨渠道回退、业务错误、UTF-8 分段、局部成功防重发、结构化 outbox 与消息回执。

PostgreSQL 测试只创建并清理独立 schema，覆盖迁移和从数据库重新读取队列内容。真实平台消息未发送。启用新版应用前执行项目正常迁移流程以应用 0202；本次测试不会修改运行中业务 schema。

本次验证结果：13 个测试文件、112 项测试全部通过（含独立 PostgreSQL schema）；服务端构建、测试/工具 TypeScript 检查、改动文件 ESLint 检查通过。

官方协议参考：

- https://open.feishu.cn/document/feishu-cards/card-json-v2-structure
- https://open.feishu.cn/document/feishu-cards/card-json-v2-components/interactive-components/button
- https://open.feishu.cn/document/server-docs/im-v1/message/create
- https://open.feishu.cn/document/server-docs/im-v1/message/patch
- https://open-dingtalk.github.io/developerpedia/docs/learn/bot/appbot/receive/
- https://core.telegram.org/bots/api
