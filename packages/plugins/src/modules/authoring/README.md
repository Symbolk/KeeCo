# 内置创作插件

## 插件边界决策

个人桌面端、Web 和 worker 使用同一组四个内置 Cordis 插件。每个插件有自己的包标识、命令、会话工具和代码版本：

| 插件              | 会话命令          | 能力边界                                                               |
| ----------------- | ----------------- | ---------------------------------------------------------------------- |
| `agent-creator`   | `/agent-creator`  | 创建并测试私有 Agent 草稿；只有请求新增配套技能时才调用 `skill.create` |
| `skill-creator`   | `/skill-creator`  | 创建并测试私有 Skill 草稿，准备发布确认                                |
| `agent-optimizer` | `/agent-optimize` | 为已有 Agent 准备指令优化实验，保留模型、图和依赖                      |
| `skill-optimizer` | `/skill-optimize` | 为已有 Skill 准备指令优化实验，保留独立验证集                          |

创建的交付物是新草稿，优化的交付物是已有资源的候选修订。按资源合并为两个插件会把创建与实验绑在同一生命周期；按操作合并则会把 Agent 与 Skill 的依赖、授权和历史版本绑在一起。保留四个现有包，既能分别启用，也能继续恢复旧任务固定的版本。`@keeco/creator-runtime` 协调草稿、测试证据和发布确认；`@keeco/optimization-runtime` 管理实验预算、独立验证和采用。两者都由宿主提供。草稿测试失败时，Creator 也可以调用对应的优化策略修复草稿，不需要用户再输入一条命令。

会话选择器从实际挂载的插件和可执行工具生成选项；选择插件不会授予资源权限。创建插件提供七项草稿操作，优化插件提供四项准备操作。正式发布、开始优化实验和采用候选仍走已有的用户确认入口。

个人宿主先挂载随包贡献，再在所有者可用时校验并归档代码。任务只绑定已校验版本；归档失败可以重试，归档期间停用插件不会重新启用它。已经固定的代码、资源 ID 和回执保留在原存储中。

[Figma 标识与页面元素](https://www.figma.com/design/BOyoaVm2Ngjd4HhZpZ1AVk?node-id=3-100)：机器人表示 Agent，书页表示 Skill；右上角加号表示创建，调节杆表示优化。会话目录、已选项和详情使用同一组 SVG。可用插件的详情可将命令和示例带入会话草稿。

根工作区使用 `packages/plugins/src/modules/*/*` 发现子包；TypeScript 项目引用、架构检查、第一方代码归档及恢复都识别嵌套目录。源码移动不改变已保存的 `@keeco/*` 插件标识。

## 共创指导与插件文档

`authoring-guidance`（`@keeco/authoring-guidance`）提供需求、资源、评测、交付四项版本化指导 Skill。四个 Creator／Optimizer 插件从真实 `skills/<name>/SKILL.md` 加载指令，发布代码归档同时携带声明的 `README.md`、`keeco.yaml`、`plugin.json` 和 `skills/`，历史任务恢复固定版本。

每个插件在 `keeco.yaml` 中以 `spec.contains.skills` 声明随包技能，按 Agent Plugins 布局提供 `plugin.json`、`README.md`、`skills/<name>/SKILL.md` 和技能内 `references/`；应用商店详情直接读取这些随包文件并支持相对文档链接。清单通过仓库 Agent Plugins 解析器校验，不代表所有外部宿主均能运行 KeeCo 的宿主工具。
