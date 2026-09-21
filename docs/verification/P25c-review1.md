# P25c 在途审查：消息边界与既有核心接点

2026-09-19 12:07。本报告针对在途源码，不作为首轮完成验收；编码者继续保有独占写入窗口。root 没有修改 ACP 业务代码。

## 已实证：带换行的大帧绕过 maxLineBytes

root 通过 `node --import tsx --input-type=module` 直接导入当前 `transport.ts` 的 `boundedLineLength`，使用纯内存 ReadableStream，设置上限 8 字节：

```text
terminated-large { accepted: true, received: 101 }
split-terminated-large { accepted: true, received: 10 }
unterminated-large { accepted: false, received: 0,
  error: 'acp frame exceeds maxLineBytes=8 (no newline within bound)' }
```

日志 `/tmp/keeco-acp-line-bound-root.log`。三个输入分别为 100 个 A 后换行、先 7 个 A 再 2 个 A 后换行、100 个 A 不换行。当前代码只计算最后换行之后的尾段，完整行与跨块累计在遇到换行时逃过检查。

必须逐行维护跨块字节数，对块中的每条完整行及尾段全部核实，包含多条短行后超长行、恰好边界、CRLF/UTF-8 字节语义。不能只增加上限或只测无换行输入。接入真实 SDK 前的原始字节流也必须经过该限制。

## 已实证：服务读取环境变量违反架构门禁

`transport.ts` 的 spawnFirstPartyTrustedChild 使用 `process.env` 及其展开。根独立运行 check-boundaries 明确报 yaml-config violation（日志 `/tmp/keeco-integration-1206-boundaries.log`）。子进程参数应由 bootstrap 的已验证配置/显式端口提供，不从服务读取或继承操作员环境。第一方测试宿主与生产宿主分开说明，测试需要的值在 fixture 中显式提供，不加规则豁免。

## 已发现的核心接点偏差

请同步阅读 [SDK 审查](P25c-api-review.md) 和 [核心集成设计](../plans/2026-09-19-acp-core-integration.md)（后者正在补齐）。当前 agent.ts 的 composeTurnPrompt 把协议记录里的 promptText/outputText 拼成 User/Assistant 文本；这不是原核心的可信角色、工具结果与权限上下文回放。load 不能把协议文本副本变成执行历史权威。

需按既有 Run/调用账本的持久关联设计可信多轮历史接点。若核心接口需增量，在报告中精确列明所需方法、文件和消费位置，交 root 协调 E01 的写入窗口；不能用拼接文本交付假闭环，也不能把多轮需求删掉。P07 长期 stdio 与进程树清理接点同理，不能把仅等父进程退出的 helper 声称完整进程树确认。

本轮全仓 `npm run check` 在 lint 停止：Office 14 项、ACP agent.ts 1 项，共 15 项；没有进入后续类型/测试/构建。该结果仅是当时在途快照，编码者只修本域问题，不能私改 Office 或运行全仓检查。完成原 P25c 行为及限定验证后再交 root 集成。
