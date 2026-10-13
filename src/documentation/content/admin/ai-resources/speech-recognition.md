# 语音识别

## 页面目标

为工作区选择并配置语音识别（ASR）供应商，控制语音识别能力是否启用。

## 功能入口

- 菜单：<a class="docs-product-jump" href="/tenant/speech-recognition" target="_top" rel="noopener">AI 资源供给 → 语音识别</a>
- 路由：`/tenant/speech-recognition?tid=:tenantId`

## 主要操作

1. 选择语音识别供应商。
2. 按供应商填写端点、模型和鉴权字段；启用前必须补齐必填项。
3. 使用页面顶部开关启用或停用工作区的语音识别能力。
4. 保存后确认配置成功。密钥字段只显示是否已配置，留空时不会在页面中暴露原值。

## 状态与权限

页面需要明确的工作区上下文。具备成员管理权限的管理员可以更新配置；其他用户只能查看。轮换密钥后应使用受控请求验证识别链路。

## 相关功能

- [API 网关路由](./endpoints.md)
- [模型目录](./models.md)
- [链路追踪](./traces.md)
- [操作审计](../security/audit.md)
