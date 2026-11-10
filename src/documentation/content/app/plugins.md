# 插件

插件用于让智能体连接企业工具和业务系统。

## 功能入口

- 左侧栏：<a class="docs-product-jump" href="/market/plugins" target="_top" rel="noopener">集市 · 插件</a>
- 路由：`/market/plugins`
- 租户管理端：`/tenant/plugins`
- 当前状态：市场使用 Cordis 17 Kind；仓库内置 Package 可被发现和适配

## 当前可用范围

普通集市只展示真实 Package 产品，不展示 RuntimeKernel 为平台运行准备的内部 Provider，也不按 17 种
Kind 自动生成占位卡。每张卡显示 Kind 和配置状态。

1. 查看插件实现的 Cordis Kind 和 operation；
2. 查看插件是否需要配置；
3. 只选择状态为“可用”的插件；
4. 在智能体或工作流发布时固化选择，运行中不读取可变市场状态。

当前仓库提供 Orchestrator/HTTP、Tool/HTTP、Memory/MCP、Memory/HTTP 和 Channel/HTTP
独立实现。HTTP、MCP 不是插件类型，只是对应 Kind 的实现协议。需要连接或部署配置的 Package
会继续展示为“未配置”，但不会进入选择或执行链路。Channel 插件在进程启动时绑定到 messaging
Host，不进入 Collaboration Run 装配图。

## 状态与权限

插件涉及外部系统和数据授权。以管理页面展示的安装范围、激活租约、管理员审批和可撤销状态为准；
Market 可发现不等于绕过权限直接执行。

## 相关功能

- [开始使用智能体](./agent-catalog.md)
- [技能](./skills.md)
