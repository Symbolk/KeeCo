---
sidebar_position: 4
---

# AI 工具

Coding 工具包括 Codex、Claude Code、Cursor、OpenCode、Cline 等本地编程助手。

这些工具通过平台网关调用模型，不需要上游供应商 Key。

## 1. 创建 Coding Agent Key

进入 <a class="docs-product-jump" href="/profile/api-keys" target="_top" rel="noopener">个人中心 → API Keys</a>，用途选择「接入 Coding 工具」。

完整 Key 可随时在个人中心复制，请勿分享。

## 2. 确认网关地址

OpenAI 兼容工具使用：

```bash
{{PLATFORM_ORIGIN}}/api/gateway/v1
```

Claude Code 使用：

```bash
{{PLATFORM_ORIGIN}}/api/gateway/anthropic
```

## 3. 确认模型 ID

工具配置中的模型 ID 必须来自当前账号已授权的模型。

不要填写模型展示名称。

## 4. 选择工具文档

按你正在使用的工具查看具体文档：

- [Codex](./codex.md)
- [Claude Code](./claude-code.md)
- [CodeBuddy](./codebuddy.md)
- [Cursor](./cursor.md)
- [OpenCode](./opencode.md)
- [OpenClaw](./openclaw.md)
- [Qoder / Roo Code](./qoder.md)
- [TRAE](./trae.md)
- [Cline](./cline.md)
- [其他工具](./other.md)

## 5. 验证是否接入成功

第一次接入后，先让工具执行一个只读任务，例如：

```text
请总结这个项目的目录结构，不要修改文件。
```

确认返回正常后，再执行实际开发任务。

## 常见问题

### Coding 工具应该用哪个 Key

使用 Coding Agent 专用 Key。

不要复用普通 MaaS API Key。

### Claude Code 为什么网关地址不同

Claude Code 使用 Anthropic Messages 兼容入口，所以 Base URL 不同于 Codex、Cursor、Cline 这类 OpenAI 兼容工具。
