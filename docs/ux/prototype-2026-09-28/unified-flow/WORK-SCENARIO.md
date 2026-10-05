# 从客户需求到上线评审包：交互验收场景

本轮替换“纪要 + 预算追加”脚本。目标是同一会话内完成一次有数据依赖、人工介入、返工与交付回执的工作。它是可交互的前端验收原型，不伪装成已接入模型或真实多人服务。

## 单一目标

为青禾零售的门店试点准备评审包：预算不超过 12 万元，保留原始资料，生成实施方案、预算明细与可交互测算，并在确认后交付到产品团队。材料包括客户需求、两版报价、门店数据、历史验收记录。后续邮件只起草、不发送。

## 从执行到界面

| 环节         | 实际变化                                                       | 用户看到什么 / 可以做什么                                       |
| ------------ | -------------------------------------------------------------- | --------------------------------------------------------------- |
| 输入接纳     | 固定样例输入先接纳，再进入会话                                 | 一次发送；来源附件可打开                                        |
| 上下文与能力 | 读取工作区规则、检索资料、加载技能；绑定 Cordis 插件拥有的能力 | 技能读取与应用分开，工具来源与子调用可追溯                      |
| 数据整理     | 并行读取、CRM 限流重试、去重、口径冲突                         | 原失败保留；选择报价来源，选择结果进入后续计算                  |
| DSL          | 校验引用失败后修订；通过后才派发                               | 源码、诊断、版本、依赖步骤和运行状态可查看                      |
| 并行任务     | 成本与实施分析分支；汇合后才生成结论                           | 两个分支保留各自调用和结果，不把委派当完成                      |
| GenUI        | schema 与模型数据驱动参数表单；本地草稿不修改权威结果          | 修改门店数 / 预备费，计算预览，提交后接纳、重算；超预算不能提交 |
| 产物协同     | 方案、预算、测算面板引用同一份已接纳参数                       | 版本卡片及来源，旧版不覆盖；后续变更使依赖项待复核              |
| 文本协同     | 人工编辑与智能体补丁基于相同旧版本；产生版本冲突               | 比较原文、你的修改、建议；保留自己 / 接受建议 / 合并并继续      |
| 验证与修复   | 文本、金额、参数关联核对；导出失败、修复后重试                 | 失败项与修复证据保留；三个产物明确绑定同一次验收                |
| 排队与交付   | 后续邮件草稿留在队列；当前评审包先结算                         | 队列不是已发送聊天；交付确认绑定具体产物版本与目的地            |
| 不确定回执   | 写入后连接中断，状态未知；只读查询幂等键核对                   | 不重复发布；回执到达后才显示已交付                              |
| 后续工作     | 当前工作结束后认领排队输入，生成邮件草稿                       | 草稿未发送；结果、限制、去向和可下载文件形成闭环                |

## 来源与边界（2026-09-29 核对）

- **Codex**：本机官方 checkout `codex-rs/app-server/README.md` 的 `turn/steer`、`item/started/completed`、`turn/diff/updated`、`turn/plan/updated` 与命令输出增量。借用稳定身份与明确终态；不声称开放了桌面渲染源码。[官方协议](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
- **ZCode**：固定提交 `29628c9acdb81b703bbd4080c207a0e7ce5e276e`。动态工作流编译器有类型、依赖和 schema 分析；产物有 chart/table/metrics/board 预设与条目更新语义。借用编译与运行分离、产物有结构的设计，不复制或执行其编译器。[动态工作流](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/apps/zcode-cli/packages/dynamic-workflow/README.md)、[产物模型](https://github.com/zai-org/ZCode/blob/29628c9acdb81b703bbd4080c207a0e7ce5e276e/packages/ui/src/app-shell/workflow-artifacts/presets/spec.ts)
- **DeepSeek Harness**：工具根调用及 PTC 子调用由稳定身份投影；工作流运行、阶段、成员生命周期可回放；后台工作有独立日志与结束状态，排队输入不混入已接纳历史。采用分层调用与队列语义；不把 DSH 有限的工作流 UI 说成含全部日志或静态拓扑。[工具展示](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-tool/README.md)、[工作流运行](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-workflow-run/README.md)、[工作流工具](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/workflow/tool-workflow/README.md)、[会话输入](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-conversation/README.md)
- **OpenClaw**：Lobster 支持批准检查点和恢复；当前 widget/A2UI 支持稳定名称更新与动作回传，动作授权与展示分开。采用恢复门控、状态表单与动作闭环；不把 macOS 仅展示面板当成可执行 A2UI 宿主。[Lobster](https://docs.openclaw.ai/tools/lobster)、[widgets](https://docs.openclaw.ai/tools/show-widget)、[A2UI](https://docs.openclaw.ai/web/dashboards)

**KeeCo 的新增设计**：跨产物依赖失效、文本三方合并、交付版本锁定与未知副作用对账。这些是本原型结合 KeeCo 需求设计的策略，不宣称四个项目已经具备同样的业务功能。

## 实现约束

场景驱动器与界面投影分离，动作走同一事件入口；节点在原位更新，读历史不抢滚动，用户打开的侧栏不被播放覆盖。金额由同一纯函数计算，表格、图、文档和下载复用同一快照。DSL 是可检查的示例契约，校验/执行使用受控模拟事件；不 eval 生成代码。GenUI 使用固定白名单组件，不载入外部脚本。所有场景身份为固定标签或本次演示序号，无前端业务 UUID。

只读源码、静态编辑和现有预览浏览器验收；不启动服务或运行业务测试、构建、迁移。生产协议服从现行 KeeCo 运行时契约，原型事件不另立生产 API。
