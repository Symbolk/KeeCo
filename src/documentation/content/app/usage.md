# 查看用量与额度

个人用量页面帮助你判断本月模型调用了多少、费用来自哪里、剩余额度是否足够，以及调用异常是否与额度有关。

## 快速查看

1. 打开右上角个人入口，进入 <a class="docs-product-jump" href="/profile" target="_top" rel="noopener">个人中心</a>。
2. 进入 <a class="docs-product-jump" href="/profile/token" target="_top" rel="noopener">Token 用量</a>查看请求数、输入/输出 Token、趋势和模型排行。
3. 进入 <a class="docs-product-jump" href="/profile/billing" target="_top" rel="noopener">费用账单</a>查看本月费用、费用额度和剩余额度。
4. 时间或金额异常时，先检查筛选范围，再按模型、智能体或应用定位来源。

![Token 用量](./assets/07-token-usage.png)

## 指标怎么理解

| 指标       | 含义                           | 适合判断什么                 |
| ---------- | ------------------------------ | ---------------------------- |
| 请求次数   | 发起模型调用的次数             | 是否存在短时间高频调用       |
| 输入 Token | 模型读取的内容量               | 长文档、长上下文是否推高消耗 |
| 输出 Token | 模型生成的内容量               | 回复长度是否超出任务需要     |
| 预估费用   | 按当前价格和汇率估算的成本     | 哪些模型或应用贡献主要费用   |
| 剩余额度   | 当前周期仍可使用的费用或 Token | 是否会因达到上限而停止调用   |

费用以页面显示的币种、价格和汇率口径为准。数据仍在汇总时，以页面更新时间和状态提示为准；没有用量时显示零值或空态。

## 额度接近或达到上限

- 先按模型和应用确认主要消耗来源，停止不必要的批量或重复任务。
- 使用 Coding Agent 时，检查是否有遗留进程持续重试。
- 确认属于正常业务增长后，联系管理员申请调整额度，并说明用途、预计规模和持续时间。
- 页面显示 `quota_exceeded` 时，本次请求通常已在转发给上游模型前被阻止。

## Coding Agent 没有用量记录

1. 确认工具使用的是 Coding Agent 专用 Key，而不是普通 MaaS Key。
2. 回到 Coding Agent 页面查看 Key 的最后使用时间。
3. 核对工具中的 Base URL 和模型 ID。
4. 仍无记录时，把 Key 名称、请求时间和错误提示提供给管理员；不要发送完整 Key。

## 相关功能

- [使用 MaaS](./maas.md)
- [接入 Coding 工具](./coding-agent/index.md)
- [管理个人设置](./profile/overview.md)
