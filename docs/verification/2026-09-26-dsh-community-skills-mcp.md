# DSH 社区插件与 KeeCo Skill / MCP 核查

2026-09-26。候选来自独立的 [DSH Plugin Registry](https://github.com/dshplugin-app/deepseek-harness-plugins#popular-deepseek-harness-plugins) 热门列表；星数重新从各自 GitHub 仓库读取，故与目录快照不一致。只读取仓库清单、描述符和三个 Skill 文本，没有安装或执行社区代码。下表是从热门候选中选出的 10 个，不声称覆盖整个社区的实时前十。

| 候选（当前 GitHub ★）                                                         | 仓库形态与 KeeCo 判定                                                                                                                                                       |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DSH Web UI](https://github.com/zhu1090093659/dsh-web)（8014）                | `dsh.bundle` 装配整套 DSH Web；KeeCo 前端与服务不同，不能直接挂载。目录中的旧仓库名已重定向。                                                                               |
| [dsh-market](https://github.com/dsh-market/dsh-market)（4572）                | DSH Settings 插件市场，依赖 DSH 客户端注入点；KeeCo 已有独立市场，不能直接挂载。                                                                                            |
| [ModLens](https://github.com/liustack/modlens)（4038）                        | DSH bundle + `SKILL.md`。KeeCo `parseAgentSkill` 接受其指令字节；指令要求另装 CLI、网络及视觉提供方，尚不等于可在 KeeCo 执行。                                              |
| [DSH Better Sidebar](https://github.com/omdsh-dev/DSH-better-sidebar)（3748） | DSH Web UI 插槽和多个 `@deepseek-ai/dsh-client-*` peer，不能直接挂载。                                                                                                      |
| [dsh-cc-tui](https://github.com/ccch1mneyyy/dsh-TUI)（3175）                  | DSH 终端 profile，依赖 DSH agent/session/host 服务；KeeCo 没有对应终端宿主。                                                                                                |
| [dsh-agent-teams](https://github.com/NanmiCoder/dsh-agent-teams)（1805）      | DSH 协作服务和 Web 插槽；KeeCo 有自己的协作权威，不能直接共用任务状态。                                                                                                     |
| [Aegis](https://github.com/GanyuanRan/Aegis)（1282）                          | 多宿主工作流技能包 + DSH patch；单独的 `using-aegis/SKILL.md` 通过 KeeCo Agent Skill 语法解析，整个包的跨文件/宿主行为尚未验证。                                            |
| [dsh-vision-router](https://github.com/ysr666/dsh-vision-router)（1118）      | DSH 模型与客户端能力路由插件；依赖 DSH 注入点，不能直接挂载。                                                                                                               |
| [DSH Vision Toolkit](https://github.com/Anionex/dsh-vision-toolkit)（882）    | DSH 工具和客户端插件；其 `assets/skill/SKILL.md` 无 Agent Skills YAML frontmatter，KeeCo 标准解析器拒绝，不能当作独立 Skill 导入。                                          |
| [sandbase-harness](https://github.com/sandbaseai/sandbase-harness)（672）     | `agent-plugin/mcp.json` 符合标准静态语法，声明 Docker stdio MCP。KeeCo 生产安装宿主目前只接收 `streamable-http`，不会执行该容器；需经隔离宿主适配或提供经审批的 HTTP 端点。 |

这些项目的 `package.json` 均声明 DSH bundle 或 DSH 专用客户端/服务依赖。KeeCo 的 `cordis@4.0.0-rc.10` 与 DSH 的 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-*` 不是可互换的宿主。现有 `parseDshRelease` 只识别旧 `tlaic.plugin.release/v1` 发行文档，不能把上述 `dsh.bundle` 清单判为可执行安装包。静态 Skill/MCP 解析结果仅说明格式可读，不说明授权、依赖、执行或副作用已验证。

## KeeCo 实测

- Skill：目录页面当前为空。Skill 管理、个人草稿、修订封存、指令字节核对与 `skill.read` 有服务和测试；员工目录主要提供元数据浏览，从市场页“创建”菜单看不到无 `agent.manage` 权限者的导入入口。ModLens、Aegis 样本通过 `parseAgentSkill`，Vision Toolkit 样本因缺 frontmatter 被拒绝。
- MCP：HTTP 和 stdio 两种协议 profile 的互操作夹具通过，但标准插件**生产安装**仅接收经批准的 `streamable-http` 组件。审批绑定、工具调用、恢复和关闭由安装宿主管理。`sandbase-harness` 的 stdio 描述符仅静态通过，不能按当前生产安装路径运行。
- 13 个 Skill/MCP 定向测试文件共 127 项通过；5 个 PostgreSQL 文件初跑 11 项通过、1 项失败。失败揭露 Agent 插件目录和候选解析路由未接入 `buildApp`，以及 API/独立 Worker 的执行绑定缺少插件安装权威。现已补齐，发布 Agent → 批准 MCP → 关闭 API → Worker 恢复 → 协作执行的 PostgreSQL 测试通过。目录、候选解析与该跨进程流程复跑 10 项通过。新接通的目录与候选解析路由按目录权限逐请求判定；旧 `/api/self/v1/plugins` 路径转到同一目录处理器的个人范围。
- 插件导入的数据库路径还存在一个装配缺口：API 已创建 `PluginPlatformService`，却没有传给生态导入路由，导致 `registerPackage` 总是 503。接通后 `tests/imports-ecosystem-api.test.ts` 的 4 项测试通过，包含管理员将静态检查通过的旧 DSH 包登记为 `untrusted`、普通成员被拒绝。这里仅登记安装候选，不运行包代码。
- `npm run build:server`、改动文件的 ESLint/Prettier、`git diff --check` 通过；原前端契约快照的 `npm run frontend:check` 通过。全量 `npm run check` 的 lint/typecheck 通过，后端测试阶段失败，未进入其后的客户端测试、构建与格式阶段。全量测试运行时曾出现 10 项失败，其中 4 项是同期编辑的用例，已复跑通过；插件导入的 2 项也已修复并复跑通过。余下 4 项在单独复跑仍失败：协作事件多出 `output.delta`、协作资源事件未在等待窗口投递、观察活动修订号为 4 而断言为 3、API 覆盖台账与当前前后端源码存在 88 处漂移。这些问题不由本次 Skill/MCP 路由与执行绑定测试覆盖，故全量检查仍不通过。

这些验证没有使用外部插件的真实网络服务或安装它们，因此表中的 KeeCo 结论是当前代码和静态样本的兼容性判断；第三方运行质量仍需在隔离环境单独验收。
