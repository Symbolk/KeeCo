# Agent Memory PPT 会话故障核查

目标会话：`01a11182-71c6-700d-9335-53acc482afc8`。
目标运行：`01a11182-779b-714e-8012-bfce89e13061`。
用户输入与截图一致：Agent Memory 目前的研究内容都有哪些，帮我写一个 PPT。
北京时间 2026-10-06 21:58:45 提交，21:59:16 失败。

## 本次运行的证据

通过强制只读数据库连接查询运行、调用、attempt 和 websearch 审计：

- `agent.plan` 成功。
- 两个 `web.search` 与一个 `web.fetch` 均失败，调用回执只有 `native_tool_failed / policy_denied`。
- 对应时间的三条网络审计均为 `ssrf_blocked`，`requestCount=0`、`sentBytes=0`；请求在建立外部 HTTP 请求前被拦截。
- 最后一次 `model.generate` 失败，错误为 `provider_invalid_response / model provider response carried no message`。同一时间的 SophNet 失败 trace 耗时 1097 ms，首片 1025 ms，不是长时间超时。
- 没有 Office 创建或写入调用，不能认为 PPT 已生成。

## 运行版本和可复现缺陷

本机常驻 API 进程仍从 `.local/service-releases/e643257-shared-data-20261006` 加载代码；21:56:45 启动。直接检查该发布物确认：

- OpenAI 兼容 SSE 解析器仍用空字符串覆盖之前片段中的工具 ID / 名称，随后过滤掉该调用。
- WebSearchError 仍仅输出错误码，不附带工作区已有的固定原因说明。

本次使用同一份合成 SSE 离线对比：首片包含 `call-office / session_office`，后续参数片段包含空 ID / 名称。实际发布物报 `provider_invalid_response`，当前工作区构建产物正确恢复完整工具调用及 JSON 参数。

这是确定存在的发布版本缺陷。本次失败 trace 没有保存原始 SSE，不能据此断言此次最后一个响应必然也是空 ID 覆盖，亦可能是实际空完成或提前断流。工作区已有的有限重试与完成状态分类同样尚未因此次核查上线。

## 网络复验

本机系统 DNS 的 IPv4 结果：

| 域名 | 系统 DNS |
| --- | --- |
| arxiv.org | 198.18.1.68 |
| html.duckduckgo.com | 198.18.1.70 |

这类保留地址会被现有 SafeWebTransport 按非公网目标处理。此前同机研究会话也有相同证据，见其他 2026-10-06 会话核查报告。

诊断中显式使用 `223.5.5.5` 获取公网地址，再通过原有 SafeWebTransport 执行请求，仍保留 ACL、地址校验、固定 IP 连接和重定向检查：

- 截图里的 `https://arxiv.org/abs/2404.13501` 返回 HTTP 200，42783 字节。
- DuckDuckGo 搜索入口仍返回 `upstream_error`。DNS 恢复不等于搜索出口可用，不能宣称联网检索已修复。

诊断仅在进程内注入 resolver，没有改系统 DNS、租户白名单、服务配置或网络安全策略。

## 后续动作与本轮边界

需要将已有模型解析修复及网络原因诊断发布到实际执行服务，同时解决执行节点的 DNS 和搜索出口；只刷新前端或反复提交不能消除这两类问题。若本机与测试服务共同领取共享数据库任务，两边实际执行版本与网络都需要核对。

用户已确认截图来自本机开发页面。本轮未核验测试容器版本。

### 本机热修复候选

已基于当前运行目录创建独立候选 `.local/service-releases/e643257-session-errors-20261006`。仅带入 11 个相关源文件：各协议的空完成分类、OpenAI 流式工具身份修复、有限重试及 gateway 接线、网络错误原因说明。文件摘要与确切编译产物摘要见该目录 `session-error-hotfix.json`。

整目录重新构建暴露了发布目录已有的 Office scenario 与消息 hydration 源码/产物不匹配错误，因此没有采用整目录重新生成的输出。所有无关 dist 文件已恢复为原运行发布物的字节；独立核对确认变更的 37 个 JS、类型及映射产物均在上述 11 文件范围内。此候选是范围受控的现有发布物热修复，不能称为整个源码树已构建通过。

候选目录内运行模型空完成/流式解析、网页服务、网页授权及 HTTP 路由回归：4 文件，66 项通过、1 项跳过。日志 `hotfix-tests.log`。

本机代理为 Shadowrocket。只读查看其当前规则发现 `0.0.0.0/1` 和 `128.0.0.0/1` 均为 DIRECT，覆盖全部 IPv4，另有对应 IPv6 直连规则。因此即使取得真实公网 IP，固定 IP 的搜索请求仍可能直连失败。没有修改这些全局代理规则。

本机 LaunchAgent 在工作区外：`/Users/zhpeng/Library/LaunchAgents/com.keeco.api.plist`。遵循工作区 AGENTS.md，已请求用户明确授权访问该文件并切换服务；候选尚未启用。没有重新提交用户任务、调用真实模型、修改原会话/产物或运行数据库迁移。

### 用户授权后的本机切换

用户确认后，已备份并修改上述 LaunchAgent，将启动入口切到独立热修复目录，正常停止旧服务并重新加载。停止前没有在途 attempt。首次 bootstrap 发生在旧服务退出期间而失败；确认退出后重新加载成功。最终核对启动参数为 Node、新入口、`--config`、原配置四项，无额外旧入口参数。

最终进程 PID `31830`，北京时间 22:17:05 开始监听。本机 `/health/live` 返回 200 / alive，`/health/ready` 返回 200 / ready，数据库 ready。再次校验 37 个限定产物摘要均匹配，`node_modules/@keeco/agent-runtime` 实际解析到新发布目录。

补充 gateway dispatch 回归 9 项通过；此次定向验证总计 75 项通过、1 项跳过。服务健康检查不代表原 PPT 业务已完成，没有重新提交原任务或声称网络问题已解决。

切换回执：`.local/session-error-cutover-20261006/receipt.json`。原启动配置：同目录 `com.keeco.api.before.plist`。原发布目录保留，可停止新服务后恢复原 plist 并重新 bootstrap。系统 DNS、Shadowrocket 规则及测试站均未修改。
