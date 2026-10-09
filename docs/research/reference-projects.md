# 产品与架构参考项目

登记日期：2026-10-07。按用户要求将 PilotDeck 列为持续参考项目。本清单记录参考范围，不表示采用其全部架构或已完成集成。

## PilotDeck：个人初始化与任务模型路由

- 官方仓库：https://github.com/OpenBMB/PilotDeck
- 本地目录：`/Users/zhpeng/workspace/opensource/PilotDeck`
- 本轮阅读的本地 HEAD：`cae2182`（2026-06-01）；本地工作区源码是本轮机制分析依据，不声称它代表上游最新版本。
- 定位：以 WorkSpace 为核心的任务型 Agent 生产力平台。
- 重点参考：从模型配置进入使用的短路径；供应商预设与高级配置分层；连接测试；RouterRuntime 的决策与执行分离；会话内模型选择保持；按任务统计用量；首个内容事件之后停止自动 fallback。
- 证据入口：
  - `ui/src/components/onboarding/view/Onboarding.tsx`：当前主引导直接挂载模型配置步骤，保存后完成 onboarding。
  - `ui/src/components/onboarding/view/subcomponents/LlmConfigurationStep.tsx`：供应商预设、自定义端点、测试和保存。
  - `src/model/ModelRuntime.ts`：规范模型请求与协议执行入口。
  - `src/router/RouterRuntime.ts`：`decide`、`execute`、sticky、fallback、用量观察与流式提交边界。
  - `src/gateway/Gateway.ts`：会话 Gateway；与模型 RouterRuntime 的职责不同。
- 借鉴边界：不把 README 成本数字当作 KeeCo 性能承诺；当前发现的本地配置读写方式不能直接替代 KeeCo 的多租户授权与密钥保管；没有据此认定 PilotDeck 已具备企业 MaaS 治理闭环。

## HiMarket / Higress：能力开放与网关治理

- 官方仓库：https://github.com/higress-group/himarket
- 官方架构：https://github.com/higress-group/himarket#system-architecture
- 操作指南：https://higress.io/en/docs/himarket/himarket-usage/
- 网关能力：https://higress.io/ai-gateway
- 多模型代理：https://higress.io/docs/ai/scene-guide/multi-proxy
- 本轮证据：2026-10-07 在线官方文档；未进行本地部署和源码级完整审计。
- 重点参考：模型资源与消费凭证分离；API 产品的可见、申请、授权与使用；统一协议接入；模型负载均衡、fallback、Token 限流及观测。
- 职责边界：HiMarket 负责门户、产品和消费管理，Higress 承担实际网关请求处理。区分社区实现、配套组件和商业产品能力。
- 对 KeeCo 的适用方式：企业能力管理作为按需出现的管理视图；个人用户无需先创建企业、发布产品或订阅自己的模型。

## FastGPT / AI Proxy：应用平台与模型服务分工

- 官方仓库：https://github.com/labring/FastGPT 、https://github.com/labring/aiproxy
- 重点参考：应用编排与统一模型调用底座分工；多渠道、协议转换、限流、成本与调用日志。
- 本轮依据：前序讨论核对的官方文档；未将网关底座替换或部署列入本轮实施。

## 既有机制参考

- Dify：同模型多凭证轮询与冷却。本地 `dify/api/core/model_manager.py`。
- OpenClaw：显式候选链、错误分类、调用权限和冷却恢复。本地 `openclaw/src/agents/model-fallback-*.ts`。
- LangChain：重试范围与流式 fallback 边界。本地 `langchain/libs/core/langchain_core/runnables/{retry,fallbacks}.py`。

## 使用方式

比较需求与具体源码责任，引用可定位的实现。维护研究时补充检出版本、验证范围及差异；参考项目的界面、宣传能力、测试结果不能直接作为 KeeCo 已完成能力的证据。

本轮设计：[个人优先与统一模型网关](../plans/2026-10-07-personal-first-model-gateway-design.md)。
