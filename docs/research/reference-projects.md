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

## Coding Agent 对照（2026-10-09）

用户指定 DeepSeek Harness、ZCode、Codex 为编码智能体参考，优先评估个人项目闭环和现有内核复用；Cordis Coding Plugins 是可选架构，不作为采用前提。

| 项目 | 本地目录与本轮阅读提交 | 重点参考 |
|---|---|---|
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | `/Users/zhpeng/workspace/opensource/deepseek-harness`；`5badb15009ae1756c3afe0ae0cef1faafc290ccc` | 文件 provider/工具/策略分工，shell/进程任务，项目归属，目录指令与变更记录的适用边界 |
| [ZCode](https://github.com/zai-org/ZCode) | `/Users/zhpeng/workspace/opensource/ZCode`；`29628c9acdb81b703bbd4080c207a0e7ce5e276e` | 内置 Read/Write/Edit/Bash，条件写入，后台命令，Git 上下文及项目工作台 |
| [Codex](https://github.com/openai/codex) | `/Users/zhpeng/workspace/opensource/codex`；`57d57df60845f6f59e1c30c71210c8af5246b32d` | 核心补丁工具、进程管理、沙箱与授权编排、真实补丁差异；不将桌面产品全部功能算作开源实现 |

详细源码证据、六个必交付工作包及架构决策见 [Coding Agent 差距评估](2026-10-09-coding-agent-gap-analysis.md)。本轮建议首版由 KeeCo 内置领域模块接入既有原生工具桥接，独立分发有实际收益的扩展再插件化；此为设计结论，不表示 Coding 已实施，也不声称本地参考提交是上游最新版本。

## Browser-use / Computer-use 对照（2026-10-11）

- 按用户意见，DeepSeek Harness 为主要实现参考，PilotDeck 为宿主、授权和驱动交付的补充参考；ZCode、Codex 作为对照。
- 本轮固定参考：DeepSeek Harness `d7432673`、PilotDeck `6afe9c6d`、ZCode `aac47556`、Codex `8c0f7011`。DeepSeek Harness、ZCode、Codex 仅 fetch 并读取远端提交，没有切换本地工作区；PilotDeck 已在前一轮快进更新。
- [Cordis 接入评估与建议架构](2026-10-11-browser-computer-use-cordis.md)：DSH 已有 Browser-use/Cua 的 Cordis provider；优先参考其 Session 资源所有权与结果适配。PilotDeck 补充原生 Driver 生命周期和权限身份。ZCode 的公开 CUA 底层是不可用占位包；Codex 的公开策略/工具接入契约不代表桌面控制引擎完整开源。
- KeeCo 需要先补齐有状态 MCP 生命周期、动态 MCP 图片到附件的投影、设备桌面租约和原生权限宿主。本轮仅研究与设计，不表示两项能力已接入。

## Cordis 内核与资源对照（2026-10-12）

- DeepSeek Harness 本地工作区已从 `5badb150` 快进到本轮 `origin/master` 的 `d743267388641bc76f17c45ce8b4c231aed1d32c`，不再只是 fetch 后读取远端；更新后工作区干净。
- 新增上游 Cordis 参考：`/Users/zhpeng/workspace/opensource/cordis`，`main` / `c261dd2c13d65b1994adb1cdc10d7dba61542523`，core `4.0.0-rc.10`。Harness 的 `@deepseek-ai/cordis` 为 `4.0.5-alpha.1`，vendor 基线仍是上游 `4.0.0-rc.7` 加本地补丁。
- [Harness/Cordis 对比与隔离复现](2026-10-12-deepseek-harness-cordis-review.md)：Harness 在重入清理和动态配置上有增强，上游已修复它仍存在的监听器累积及加载期间配置更新问题；两者都没有把进程内插件变成多线程或完整资源隔离运行时。包含 10 类最小复现、资源限额范围及 KeeCo 建议，未修改 KeeCo 内核。
- [应用级并发、性能与存储评估](2026-10-12-cordis-harness-application-readiness.md)：补充 JSON/Domain 多 owner 一致性、同步数据库/冷历史、排队反压、日志附件增长及集群部署边界；新增 4 类隔离复现，区分事实、规模风险和待压测项。

## 使用方式

### AKO4ALL：Agentic Agent / Skill Optimization（已排入当前目标）

- 用户指定仓库：[TongmingLAIC/AKO4ALL](https://github.com/TongmingLAIC/AKO4ALL)。
- 2026-10-10 固定阅读提交 `bbd0e1cf1ce2fb19d4322a932680f4c3d175d80e`；定位为 Agentic GPU kernel 优化协议及评测脚本。读取 SKILL.md、bench-wrapper.sh、bench/kernelbench/bench.py、日志模板和许可，未运行 GPU 实验。
- [源码机制与两类优化插件设计](2026-10-10-ako-development-runtime.md)：建议复用 KeeCo 既有技能优化评测服务，Skill 优先、Agent 后续扩展，两个策略包放入 development-runtime。已完成研究与设计，插件实施和优化收益验证尚未完成。
- 任务范围与交付门槛：[AKO 优化阶段任务](../plans/2026-10-10-agentic-optimization-ako-intake.md)。不将 kernel 的性能结果推定为 Agent/Skill 优化收益。

统一入口的补充对照包括 DeerFlow、PilotDeck、OpenClaw 与 OpenHands Software Agent SDK；固定版本、实际阅读文件和采用边界见 [项目与统一 Chat / Work / Coding 设计](../plans/2026-10-09-project-unified-entry-design.md)。项目、会话和执行环境分别建模；参考通用工作流并不表示复制另一套 Agent 引擎。

比较需求与具体源码责任，引用可定位的实现。维护研究时补充检出版本、验证范围及差异；参考项目的界面、宣传能力、测试结果不能直接作为 KeeCo 已完成能力的证据。

本轮设计：[个人优先与统一模型网关](../plans/2026-10-07-personal-first-model-gateway-design.md)。


## 2026-10-16 PilotDeck更新：智能体与Office协作

按用户要求，现有本地main从`6afe9c6d`快进到`689dc12cb06e023ced13a7cdb2aa814737453bb8`（38个提交，工作区干净）。重点补读技能产物生成、内置/LibreOffice预览、ContentReference与聊天输入、FileArtifactCollector；[源码核查及采用边界](2026-10-16-pilotdeck-agent-office-reference.md)。表格Univer预览明确只读，不能视为成熟编辑保存链路；参考职责分工，不恢复自研全套Office作为前置的旧路线。
