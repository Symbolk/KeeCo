# 资产标准字段与统一 i18n 审查

2026-10-24，实施前的契约审查与范围盘点，保留作为问题依据。下文描述当时状态，不代表实施后的现状；已完成变更与验收见 [统一 i18n 实施记录](2026-10-24-asset-i18n-implementation.md)。

结论：插件、技能、智能体、工作流、模型、工具尚未采用统一 `i18n` JSON。多数 KeeCo 展示字段使用字段内 `{zh, en}`，并已进入 API、数据库、版本内容和调用快照。标准插件和标准技能入口仍要求字符串，但存在展示翻译丢失和解析层越界问题。不能通过仅修改插件页面或全局替换 `name` 类型完成统一。

## 1. 检查范围及标准边界

检索了 `packages`、`apps/api/src`、`src/client` 中资产国际化契约的直接引用，命中 143 个文件；这是契约引用数，不是全部资产实例数。逐类追踪契约、写入/持久化、标准入口、发布投影和共享前端消费。未枚举用户日常数据库、远端市场所有资产或生产部署数据。

| 对象                         | 实际适用的标准或契约                  | 本次判断                                                                        |
| ---------------------------- | ------------------------------------- | ------------------------------------------------------------------------------- |
| 标准插件包                   | Agent Plugins 1.0.0                   | `plugin.json` 保留标准字段类型与命名规则；翻译只能使用客户端扩展载体            |
| 原生 Cordis / 内置插件       | 原生模块与 KeeCo 安装、展示契约       | 运行时模块名、包坐标不套用 Agent Plugins 命名规则；对外提供标准包时另做明确适配 |
| 标准技能                     | Agent Skills                          | `SKILL.md` 的名称、目录对应关系、描述和 metadata 类型仍按技能标准校验           |
| 原生智能体 / 工作流          | KeeCo Spec、GraphDefinition、发布契约 | 采用统一展示 i18n；不能宣称全部字段属于 Agent Plugins                           |
| A2A 智能体                   | 对应版本 A2A AgentCard                | 保留字符串及协议语义；AgentCard 的展示名不等同于插件包名                        |
| 模型                         | KeeCo 模型目录和具体提供方协议        | `modelId/upstreamModelId` 保持原值，不使用插件名称正则改写                      |
| 工具                         | MCP 或 KeeCo 原生工具契约             | 协议调用名称、参数结构、权限标识保持稳定，展示翻译单独管理                      |
| 标签、文档、发布说明、表单   | KeeCo 附属展示契约                    | 一起纳入 i18n，避免只迁移一级名称                                               |
| 文件、附件、知识库、文档内容 | 各领域数据与资源契约                  | 用户命名及原始内容不是自动翻译对象，也不是插件包名                              |

规范依据：

- [Agent Plugins 1.0.0 §5、§8](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.0.0.md)：标准顶层字段封闭；未知顶层字段报告后忽略；客户端数据使用反向域名命名空间，文件放在同名顶层目录；未实现的命名空间不验证内容。
- [Agent Skills](https://agentskills.io/specification)：名称匹配技能目录，描述为字符串，`metadata` 是字符串到字符串的映射。
- [MCP tools（2025-06-18）](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)：工具 `name` 用于调用，`title` 用于展示；不将插件名称限制套用到 MCP。
- [A2A AgentCard](https://a2a-protocol.org/latest/specification/#441-agentcard)：按实际支持协议版本适配，不按插件字段名推断语义。

## 2. 已复现缺陷

### F1 — 标准插件目录覆盖翻译后的名称与摘要

位置：`apps/api/src/standard-market-catalog-projection.ts:34`，`standardMarketRelease()`。

`product` 先展开 `documentAssetLocalization(manifest)`，随后用原始字符串 `name` 和 `summary` 覆盖同名字段。`projectDisplay()` 再把这些字符串归入旧默认语言 `zh`。即使清单带有现有扩展翻译，最终目录仍丢失中英文名称和摘要；描述对象保留，导致同一对象各字段行为不一致。

复现输入：基础名称 `file-tools`，扩展名称 `{zh: '文件工具', en: 'File Tools'}`，扩展摘要 `{zh: '摘要', en: 'Summary'}`。

实得：目录名称 `{zh: 'file-tools'}`，摘要 `{zh: 'Browse files.'}`，描述仍为双语对象。

修复目标：基础协议名称与展示翻译分别保存，由同一投影读取，不用对象展开顺序决定语义。

### F2 — 已安装标准插件视图未消费翻译

位置：`apps/api/src/plugin-market-standard.ts:145`，`standardMarketPackage()`。

仅取 `originalManifest.name/description`，并将 `displayName` 设为原始名称；没有读取翻译扩展。带翻译的清单在已安装视图仍返回 `file-tools` / `Browse files.`。前端 `installedPackageToDisplay()` 只能消费收到的内容，无法恢复被遗漏的翻译。

修复目标：目录、详情、已安装列表和会话资源选择共享 i18n 投影，原始清单与安装绑定独立保留。

### F3 — 通用国际化校验先于标准字段过滤，误拒绝清单

位置：`packages/imports/src/standard/manifest.ts:23`、`packages/contracts/src/asset-localization.ts:124`。

解析器在处理未知顶层字段和扩展命名空间之前，先调用 `documentAssetLocalization(raw)`。该函数读取未知顶层 `metadata` 和 `extensions['keeco.localization']`，可能抛出错误；而后续解析器明确标注没有实现扩展命名空间、应保留而不解释。

已分别复现：

- 合法基础清单加未知顶层 `metadata: {name: 123}`，抛出 `Invalid localized text`，未按标准报告并忽略未知字段。
- 加 `extensions: {'keeco.localization': {name: 123}}`，同样抛错，未按当前“未实现扩展”的声明忽略内容。
- 标准字符串 `description` 长度为 8,001 时，先被本地翻译 schema 的 8,000 字符上限拒绝。Agent Plugins 核心描述字段没有此长度限制；客户端包体资源上限与展示字段上限应分别处理，不能把后者误报为核心清单类型违规。

影响：原本可继续加载的标准核心清单可能导入失败。新 i18n 不能继续在标准解析前调用通用资产转换。先校验核心协议，再由明确实现的命名空间解析展示扩展，并规定翻译错误的隔离及提示方式。

### F4 — 现有公共读取器不识别提议的 i18n 数据

位置：`packages/contracts/src/asset-localization.ts:44`、`:124`，`src/client/shared/assetLocalization.ts:36`。

当前仅识别字段内语言对象、若干旧平铺字段及 `keeco.localization`。输入字符串基础字段和 `i18n.en.displayName` 时，返回的仍是 `{name: {zh: 'file-tools'}}`，新 i18n 不被消费。

这属于新契约尚未实现的差距，不是原契约下的回归。仅增加 JSON 文件或 API 属性不会生效；保存、加载、搜索、编辑、运行快照和展示选择器必须一起接入。

## 3. 其他已确认的兼容性与一致性问题

### F5 — 内置会话指令包不能直接作为标准插件包导出

位置：`apps/api/src/session-command-plugins.ts:27`。

`sessionCommandSupply()` 生成名为 `plugin.json` 的内容，名称取中文展示名并拼接“指令”，且没有 `$schema`。实测首个定义生成 `name: '问答指令'`，标准解析首先报告缺少 schema；仅补 schema 后，名称仍不符合插件命名规则。

这是受信内置供给，不证明当前内置安装失败，也不代表所有原生插件都宣称标准兼容。但不能将共享安装台账视为包格式一致。若统一对外打包，应使用稳定标准名称及显式扩展，原生 `session-command` 组件的发现与执行仍属于宿主扩展能力。

### F6 — A2A 卡片输出固定混用两种语言

位置：`apps/api/src/a2a.ts:200`。

名称使用 `localizedAsset(..., 'en-US')`，描述使用 `localizedAsset(..., 'zh-CN')`；名称缺失时回退到权威 agent ID。字段类型仍是字符串，不应误报为 A2A 类型违规，但缺乏统一的基础文本/协议输出语言策略。

新方案需让同一协议文档按明确规则选择文本，不能随浏览器展示切换修改已发布协议内容或执行绑定。

### F7 — 语言、回退及源文本含义未统一

位置：`packages/contracts/src/asset-localization.ts:4`、`:31`、`:65`，`packages/contracts/src/plugin-documentation.ts:6`。

当前仅存 `zh/en`；语言以是否 `startsWith('en')` 分支选择。旧字符串统一归入 `zh`，包括英文协议文本。这是已有兼容归档规则，不是语言识别结果。没有独立默认语言和未标注语言的基础文本语义。

迁移不得据此认定所有旧字符串原本是中文。新 i18n 需明确支持的语言标签、别名归一、基础文本回退、空值清除和部分更新规则；旧语言键只在读取/迁移边界转换，不持续双写。

## 4. 各资产落点与迁移范围

| 资产               | 当前字段/边界                                                                                                     | 主要代码证据                                                                                                                                                              | 统一 i18n 的必要工作                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 标准插件           | 原始清单字符串；目录转字段对象；安装视图仍字符串                                                                  | `packages/imports/src/standard/{manifest,package,export}.ts`；`apps/api/src/{standard-market-catalog-projection,plugin-market-standard,plugin-market-display}.ts`         | 修复 F1–F3；定义命名空间和 i18n 文件发现；验证导入/导出保留翻译与原始摘要                             |
| 内置、原生插件     | `product.name/summary` 为对象；内置文案散布在源码表中；原生安装清单含 entries                                     | `apps/api/src/{bundled-plugin-catalog,cordis-plugin-catalog,cordis-plugin-views,session-command-plugins}.ts`                                                              | 将展示文案统一归入 i18n；保留模块坐标和 entries；标准包装与原生装载分别校验                           |
| 技能               | `SkillRecord.name/description` 对象；稳定 `key` 单独保存；内部 manifest v3 包含双语文本；标准 `SKILL.md` 仍字符串 | `packages/plugins/src/builtin/skills/service/src/{types,service,manifest,import,hub-client,hub-acquisition}.ts`；`packages/imports/src/standard/skill.ts`                 | 统一目录、草稿、发布、Hub 适配；内部 key 不能直接假定满足技能目录名称约束；不得往标准 metadata 塞对象 |
| 智能体             | 目录 `name` 对象；metadata、欢迎语、推荐问题等使用 AssetText；A2A 单独选语言                                      | `packages/contracts/src/graph-definition.ts`；`packages/plugins/src/builtin/agents/platform/src/{types,spec,package-manifest}.ts`；`apps/api/src/a2a.ts`                  | 主字段恢复相应基础类型；翻译集中管理；更新 schema/解析器/规范化摘要及草稿；保留发布版本               |
| 工作流             | 目录名称、描述、节点 displayName、入口 title、发布说明分散存储                                                    | `packages/plugins/src/builtin/agents/platform/src/{workflow-spec,workflow-service,workflow-lifecycle-service,graph-definition/parser}.ts`                                 | 节点/入口翻译绑定稳定标识；排序、增删后不能串位；执行图和依赖 ID 不随翻译改变                         |
| 模型               | `ModelRecord extends AssetLocalization`；modelId/upstreamModelId 等为字符串；名称偏好另存快照                     | `packages/model-gateway/src/catalog/{types,service,sqlite,pg,preference-name}.ts`                                                                                         | i18n 覆盖展示名/说明和偏好展示路径；不改写提供方别名、上游模型名、路由与能力码                        |
| 工具               | 原生工具 description 和 MCP name/description 仍字符串；display.provider/operation/summary 为对象                  | `packages/plugins/src/builtin/types.ts`；`packages/protocol-mcp/src/types.ts`；`packages/agent-runtime/src/execution/binding.ts`；`packages/harness/src/runtime/tools.ts` | 保留模型实际收到的工具定义与调用标识；翻译在 display 的统一 i18n；绑定和历史快照版本化                |
| 标签               | label/description 为对象；关联使用 tag ID                                                                         | `packages/tags/src/{types,pg,ports}.ts`；`migrations/0304_localized_tag_catalog.sql`                                                                                      | 统一展示读取与存储；不按译文合并标签或改写关联                                                        |
| 表单与参数选项     | label/help/placeholder/options[].label 为对象                                                                     | `packages/contracts/src/graph-definition.ts:954`；`packages/contracts/src/session-resources.ts`；图解析器                                                                 | 翻译映射按字段路径和稳定选项值；不改变 schema 属性名、required、enum/default 或提交值                 |
| 插件文档、发布说明 | title、releaseNotes、changelog 为对象；文档以 path/language/documentPath/digest 关联                              | `packages/contracts/src/plugin-documentation.ts`；agent/workflow lifecycle；skill-hub 契约                                                                                | 将文字和语言版本索引纳入 i18n；正文仍保留实际文件与摘要，不能只改标题就宣称正文已翻译                 |
| 会话指令与调用记录 | 指令名称/说明、sessionActivity、BoundTool.display 都携带旧双语形状                                                | `packages/contracts/src/{session-commands,session-activity,session-creations}.ts`；`packages/execution-plane/src/session-advance.ts`                                      | 新记录冻结对应 i18n；历史读取兼容，不查今天的目录覆盖旧事实                                           |
| 文件/附件/知识库   | 原文件名、用户名称与描述仍为字符串                                                                                | `packages/artifacts/src/types.ts`；`packages/document/src/types.ts`；`packages/plugins/src/builtin/knowledge/engine/src/{types,ports,service}.ts`                         | 保留用户内容与资源路径；如需可翻译的产品目录展示，另外引用统一 i18n，不强制改写原始数据               |

所有 KeeCo 实体 ID 仍为后端/受信宿主分配的 UUID v7。插件名称、技能目录名、模型协议 ID 与本地实体 ID 是不同职责，不能用标准名称替换权威 ID。

## 5. 数据库、发布与客户端约束

- PostgreSQL 的 0303–0305 已描述将技能/模型/智能体/工作流/标签的展示字段改为 JSONB，并限制部分字段为 `zh/en` 对象；不能直接把业务代码改成字符串就结束。需新增后续迁移，不能重写已执行迁移文件。此轮未连接 PostgreSQL，不能确认具体环境是否执行过这些迁移。
- SQLite 的技能、模型和智能体平台存储各有字段对象迁移与备份逻辑。若只改 DTO，这些读取升级逻辑可能再次生成旧结构；需同步升级所有者的迁移版本，并验证重复打开幂等。
- 技能 manifest v3、agent/workflow canonical 内容、插件 release/display 及执行绑定均涉及摘要或不可变快照。旧字节、摘要和签名原样保留；新写入通过明确版本演进。UI 切换语言不重新签名或重绑定任务。
- `src/client/shared/assetLocalization.ts` 当前将对象映射为同名字符串，并通过 `ASSET_SOURCE_TEXT` Symbol 带回原数据。该 Symbol 不是可序列化的 JSON 契约，不能作为新 i18n 的持久化途径。编辑器读取原始资产，展示选择器只生成视图。
- 应用端、管理台、会话资源、创作器和参数表单都需改到同一读取器。共享 UI 不代表所有 API 都已统一，本轮已证实插件两条路径不同。
- 当前标准导出器会保留非核心文件，并重新解析导出结果；它尚未理解 i18n 文件的关联和语义。不能把“文件能被带出”视为“翻译已加载”。

## 6. 建议的统一契约要求（尚未实现）

1. 基础字段保留各自标准类型。只有真正的协议标识保持固定名称；A2A 展示名、模型别名、用户文件名不机械套用插件规则。
2. 每个独立资产/发布包具有一个权威的 i18n 数据对象。包内子组件按稳定名称、节点 ID、文档逻辑路径等定位；不以展示名或数组下标作为翻译身份。
3. `i18n` 使用统一语言标签和明确的默认语言/回退策略，文本落在 `displayName/description/summary/...` 等展示职责字段中。使用白名单解析，不能将任意翻译键深合并到权限、路径、命令、模型 ID 或执行配置。
4. Agent Plugins 中使用实际由 KeeCo 控制的稳定反向域名命名空间。选择单一权威载体，例如命名空间目录内 `i18n.json`；不在标准清单顶层新增 `i18n`，也不同时维护互相覆盖的内嵌翻译与文件翻译。
5. KeeCo API/数据库可携带同结构 `i18n` JSON，标准导入导出负责载体映射。现有 `keeco.localization` 仅作为需要处理的旧入口，不自动视为已确定的正式命名空间。
6. 翻译部分更新保留其他语言；定义空字符串和删除操作的区别；保存失败不得报成功。无翻译仍能使用基础字段。
7. 不自动从展示译文生成新协议名称。缺少稳定名称或存在冲突时，先盘点原 key、目录和引用，再制定可恢复的映射，不改变实体 ID。
8. 参数描述、技能正文、欢迎语/推荐问题中实际进入模型或提交为用户消息的内容需要明确消费规则；显示语言变化不能隐式修改已开始任务的执行内容。

建议顺序：先冻结契约与标准适配边界并修复 F1–F3，再升级公共 schema/读取器和发布版本，随后迁移数据库与六类资产写入，最后切换编辑/展示并完成标准包往返及隔离验收。不得在新旧写入者并存时删除唯一可恢复的旧表示。

## 7. 本轮验证与限制

- `npm run build:server` 通过。命令使用本机已有 Node v24.18.0，仅为执行补充 PATH，未修改运行配置。
- 后端定向回归：`asset-localization.test.ts`、`agent-skills-standard.test.ts`、`plugin-market-standard-projection.test.ts`，3 文件 23 项通过。
- 前端定向回归：`shared/assetLocalization.test.tsx`、`shared/pluginMarket/display.test.ts`，2 文件 9 项通过。
- 独立内存复现覆盖标准字符串/对象名称、未知 metadata、未实现扩展、提议 i18n 的读取、目录投影、安装投影、内置指令包标准解析及描述额外长度限制，共 9 个观察。结果保存在 `.local/asset-i18n-audit/observations.json`。其中失败结果是本轮确认的问题，不代表已修复。
- 现有测试仍验证旧字段对象方案；通过不能证明新 i18n 契约已实现，现有测试也未阻止 F1–F3。
- 涉及存储的上述定向测试使用测试自身创建的临时 SQLite 文件并在 finally 清理；复现只使用合成内存对象。未向日常共享库写入测试资产，未连接云端业务资源。
- 未做全量浏览器/Electron/移动端验收、真实 PostgreSQL 迁移或生产资产清点；未修改业务代码、历史包或用户数据。完整业务整改需另按上述矩阵实施和验收。
