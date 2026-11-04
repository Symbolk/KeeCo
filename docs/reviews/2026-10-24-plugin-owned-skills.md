# 插件内置技能归属调整

2026-10-24，当前工作区。

## 调整

- 将 `meeting-skills/skills` 移到 `meeting/skills`，目录准备实现在 `meeting/skills.ts`。`createMeetingPlugin` 在同一 Cordis 生命周期内提供会议服务和会议技能目录；API 与个人本地装配不再挂载独立 `meeting-skills`。
- 编程技能原本就在 `coding/skills`，统一插件工厂为 `createCodingPlugin`、组合项为 `keeco-coding`，商店显示“编程”。不再显示独立 `coding-skills` 项。
- 商店详情直接提供会议、编程插件实际交付的四份 Skill 文档及配置说明。分发清单包含迁移后的资产，npm pack dry-run 验证八个 Skill 文件均在包内，旧 meeting-skills 编译产物已移除。
- 会议与编程 Skill 的 key、系统发布者标识及已有 ID 不变；不因移动目录产生新实体或改写已固定的历史修订。归档、撤销及用户同名内容仍由共享技能系统保护。
- 会议先取得共享 SkillService；标准插件 owner 的数据库触发器保持在工具存储初始化之后装配，避免 SQLite 后续迁移引用尚未创建的标准插件表。两者使用同一个 SkillService。

## 全量检查

内置目录共 16 个 SKILL.md，归属如下。

| 模块                             | 数量 | 检查结果                                                  |
| -------------------------------- | ---: | --------------------------------------------------------- |
| meeting                          |    4 | 已收进会议插件，删除独立注册和旧目录                      |
| coding                           |    4 | 已在插件内部，统一运行及目录名称                          |
| agent-creator、skill-creator     | 各 1 | 原本位于各插件 skills/；入口实际加载，发布清单包含 skills |
| agent-optimizer、skill-optimizer | 各 1 | 原本位于各插件 skills/；入口实际加载，发布清单包含 skills |
| authoring-guidance               |    4 | 创建器、优化器共用的支持模块，保留一份；分发包含 skills   |

`skills` 插件本身是共享技能服务与治理能力，不是某个业务插件的配套技能包，保持独立。办公场景推荐从统一技能库引用，跨场景共享，不按场景复制资产。其他内置插件未发现并列的配套 `-skills` 模块。

## 验证

- 后端构建及本轮文件 ESLint 通过。
- 隔离回归 10 文件、34 项：33 项通过，1 项未通过。通过项包含合并前技能 ID/修订复用、发布升级、归档撤销、父插件释放、SQLite 宿主、四种会议技能真实运行与完整证据分页，以及办公场景共享推荐。
- 未通过项为 `coding-skills-harness.test.ts` 后半段的上下文压缩断言：`semantic=true` 时未产生 historical-run-summary；该用例此前的技能加载、Ask/Plan/Execute 与实际文件修改断言均已通过。本轮没有改动该测试或上下文压缩实现，不把这项计为通过。
- 标准 Skill + stdio MCP 混合插件回归另 1 项通过，覆盖导入、真实工具调用、重启、升级、撤销和停用。
- 插件文档扩展检查 4 项中 3 项通过，1 项失败于已有 `benchmark-registry` 没有详情文档；会议与编程文档已通过内容和内部链接检查。按当前双语文档契约修正了原来只按单语言文件总数断言的测试。
- 合计运行测试 39 项，37 项通过、2 项未通过，不宣称全量回归通过。
- `meeting-skills.mjs` 与 `coding-skills.mjs` 两组浏览器隔离验收均通过：父插件唯一且激活、详情提供四份技能、目录与已发布内容一致、共享会话选择和刷新恢复。各自报告 `passed=true`、`cleaned=true`、`pageErrors=[]`、`requestFailures=[]`。证据位于 `.local/meeting-skills-acceptance/` 与 `.local/coding-skills-acceptance/`。
- 所有运行测试使用临时 SQLite、附件与独立 cookie；模型为本机确定性 HTTP 协议服务，不能代表真实模型的分析质量。

构建、运行测试、混合包回归、文档检查、打包清单及 lint 日志保留于 `.local/plugin-owned-skills-acceptance/`。日常 4310 服务的 cwd 仍为当前工作区，8080 返回 Vite 页面，健康 API 为 SQLite ready；未切换发布目录或向日常库写入测试数据。

这次调整的是受信内置插件的目录、装配与文档归属；没有把原生录音/UI 能力宣称为可由任意标准插件加载器执行的代码。
