# 内置创作插件

智能体与技能的开发能力分区。此目录不是一个合并后的 npm 包；子包保持独立的依赖、Cordis 注册、命令及版本绑定。

| 子包              | 包名                     | 职责                                                             |
| ----------------- | ------------------------ | ---------------------------------------------------------------- |
| `creator-runtime` | `@keeco/creator-runtime` | 中立创建契约、插件注册、持久任务、测试证据、确认与提交协调       |
| `agent-creator`   | `@keeco/agent-creator`   | `/agent-creator` 策略与 Agent 领域适配；通过能力契约调用技能创建 |
| `skill-creator`   | `@keeco/skill-creator`   | `/skill-creator` 策略与 Skill 领域适配；也可被其他开发插件调用   |

Agent/Skill 数据仍由原领域库负责；会话、模型网关、执行器与 API 的宿主装配仍在各宿主侧。客户端继续消费会话投影，不依赖这些后端包。

三个优化包已加入本分区：

| 子包                 | 包名                        | 职责                                                      |
| -------------------- | --------------------------- | --------------------------------------------------------- |
| optimization-runtime | @keeco/optimization-runtime | 持久优化循环、预算、择优、一次最终验证与真人采用          |
| skill-optimizer      | @keeco/skill-optimizer      | /skill-optimize，个人 Skill 的指令质量优化策略            |
| agent-optimizer      | @keeco/agent-optimizer      | /agent-optimize，固定模型/图/Skill 依赖的指令质量优化策略 |

固定源码研究见 [AKO 适用性与插件设计](../../../../../docs/research/2026-10-10-ako-development-runtime.md)，实现范围与验证前提见 [首版验收](../../../../../docs/reviews/2026-10-10-conversational-optimizers.md)。Creator 已在草稿测试失败后自动调用对应优化策略，并支持新 Skill 修复后刷新依赖 Agent；无需第二条命令。收益实验、成本/延迟目标及已发布 Agent 子 Skill 联动仍属后续。

根工作区使用 `packages/plugins/src/builtin/*/*` 发现子包；TypeScript 项目引用、架构检查、第一方代码归档及恢复都识别嵌套目录。源码移动不改变已保存的 `@keeco/*` 插件标识。

## 共创指导与插件文档

`authoring-guidance`（`@keeco/authoring-guidance`）提供需求、资源、评测、交付四项版本化指导 Skill。四个 Creator／Optimizer 插件从真实 `skills/<name>/SKILL.md` 加载指令，发布代码归档同时携带声明的 `README.md`、`plugin.json` 和 `skills/`，历史任务恢复固定版本。

每个插件按 Agent Plugins 布局提供 `plugin.json`、`README.md`、`skills/<name>/SKILL.md` 和技能内 `references/`；应用商店详情直接读取这些随包文件并支持相对文档链接。清单通过仓库 Agent Plugins 解析器校验，不代表所有外部宿主均能运行 KeeCo 的宿主工具。
