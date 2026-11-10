---
sidebar_position: 3
---

# 使用 MaaS

MaaS 用来查看可用模型，并通过平台网关调用模型。

## 功能入口

- 顶部导航：<a class="docs-product-jump" href="/maas" target="_top" rel="noopener">MaaS</a>
- 路由：`/maas`

## 1. 查看可用模型

进入 <a class="docs-product-jump" href="/maas" target="_top" rel="noopener">MaaS</a> 页面。

在模型目录中查看当前账号可用的模型。

调用接口时使用模型 ID，不使用模型展示名称。

## 2. 创建 API Key

进入 <a class="docs-product-jump" href="/profile/api-keys" target="_top" rel="noopener">个人中心 → API Keys</a> 创建和管理密钥。

创建时需选择用途（接入 Coding 工具 / API）。列表会返回完整 Key，可随时复制；请勿分享给他人。

旧版仅哈希存储的 Key 无法恢复明文，需删除后重新创建。

## 3. 获取调用参数

调用 OpenAI 兼容接口需要三个参数：

- Base URL
- API Key
- 模型 ID

```bash
BASE_URL={{PLATFORM_ORIGIN}}/api/gateway/v1
API_KEY=<your-maas-api-key>
MODEL_ID=<authorized-model-id>
```

## 4. 调用模型

使用支持 OpenAI 兼容接口的 SDK 或工具，把 Base URL、API Key 和模型 ID 填入配置。

模型 ID 必须来自当前账号已授权的模型。

## 5. 查看用量

请求会计入当前账号和 API Key。

如果超出个人或租户额度，请求会被平台拒绝。

## 常见问题

### 模型 ID 填什么

填写 MaaS 中展示的模型 ID。

个人供应商可直接填写“供应商标识/上游模型名”，例如 `zai/glm-5.3`，无需先新建个人模型。网关使用当前账号拥有的供应商连接，将前缀后的模型名发送给上游；带 `/` 的上游模型名会完整保留。调用入口协议须与供应商地址兼容。

“已启用”仅表示供应商配置启用，并不代表上游连通性或模型权限已经验证。API Key 权限、供应商停用和 RPM 限流仍然生效；严格 TPM 或费用预算缺少可核验的模型容量或价格时会拒绝调用，不会静默忽略预算。未登记模型的上游费用记为未知，不视为免费。

### API Key 丢了怎么办

平台不会再次展示完整 Key。

请删除旧 Key，重新创建一个新的 API Key。

## 相关功能

- [接入 Coding 工具](./coding-agent/index.md)
- [管理个人模型与供应商](./profile/overview.md)
- [查看个人用量](./usage.md)
