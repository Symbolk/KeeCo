# 资产 i18n 实施复查

2026-10-24，首次复查发现 6 处保存/投影遗漏；用户随后要求修复并扩展验证。本文件同时记录修复结果和原始问题证据。

## 修复与复验（同日追加）

用户要求的 6 项均已修复，下面的问题段落保留首次复查证据，不能再当作当前未修复状态。

| 问题 | 修复 | 验证 |
| --- | --- | --- |
| 编辑器局部 i18n 覆盖完整字典 | 读取完整表单 store，不用 `changed` 浅覆盖；共享名称、技能、标签和发布说明表单保留未注册语种及键 | 真实组件编辑、配置语种切换、法语/summary 保留；真实桌面保存、重开与重启 |
| conversation 被删除 | 保留欢迎语、推荐问题、i18n 和 followUp；移除问题时重排所有语种的索引 | 组件编辑与问题删除；桌面保存、重新读取和重启；发布安装 API |
| 创建根级 i18n 未贯通 | Agent/Workflow HTTP 完整转交；生成/加载 spec 后合并 i18n，再计算指纹与保存 | HTTP → SQLite → 关闭重开；幂等重放、翻译变更冲突、错误字典 400 |
| agent-center 缺少会话字典 | 公共 conversation DTO 透传 i18n | 原生构建 → 服务端准入 → 发布 → 安装 → 公共接口 → 真实共享会话中英文展示 |
| Hub 搜索丢字典 | 新字典保持权威，旧外部 wire 字段仅在无新字典时适配；详情合并 catalogMetadata | 注入协议响应覆盖搜索/详情、法语保留、配置语种和回退 |
| summary → description 丢翻译 | 在语义相同的投影处同步映射翻译键，不修改独立 description | 真实内置 Office 插件投影、逐语种回退、源数据不变 |

进一步复查修复了：

- 共享名称编辑弹窗保存时遗漏未注册语种和其他翻译键。
- Hub 标签和版本说明的 i18n wire/DTO 未完整透传；版本说明仅有翻译时不显示。
- 技能创建工具忽略仅修改翻译的更新，且保留候选校验遗漏 i18n。增加真实技能保存、冻结、校验及不可变发布的回归。
- 标准 description 缺省、只有 i18n.description 时，共享展示视图未产出描述。
- 创建工厂和模型配置残留 `{zh: ...}` 回退写入，改为标准字符串。

创建优先级：显式 spec 的标准字段维持既有语义；根级 i18n 按语种/字段覆盖同名翻译，保留 spec 其余翻译。未传 spec 时，标准 name 生成默认 spec。错误字典在服务边界按参数错误拒绝。

用户补充 OCI/Docker 智能体已停用后，移除了管理台 OCI 创建选项、编辑路由、菜单声明、对应工作室及镜像编辑组件，并调整入口回归；不再为它补国际化兼容。不将删除这些页面描述为清除所有通用容器/沙箱运行能力，也未删除历史业务数据。

## 本轮覆盖矩阵

| 当前支持资产/字段 | 保存和加载检查 | 展示和回退检查 |
| --- | --- | --- |
| 标准插件及内置插件 | 原清单扩展、标准导入和安装、Cordis 目录、摘要保留 | 商店/安装/智能体选择投影与 Office 实物 |
| 插件内置技能与标准 Skill | 包字典组件前缀、SKILL metadata、SQLite/PG owner、v4 发布 | 技能目录/详情/会话调用展示；真实桌面编辑与两级回退 |
| 工具/MCP 与内置工具 | 标准 MCP 目录、工具展示元数据和调用快照 | 共享工具展示及能力名称、插件 description 投影 |
| 原生智能体 | HTTP 创建/编辑、SQLite重开、PG、构建/准入/发布/安装 | 真实配置编辑器、公开会话字典、已发布智能体在共享会话的中英文展示、SessionStart 欢迎语/问题的按字段回退 |
| 工作流/节点 | HTTP 创建/草稿保存、SQLite重开、PG、节点和发布说明字典 | 共享元数据编辑器、图节点和动态界面展示 |
| 模型 | SQLite 模型目录、连接模型、偏好及企业投影 | 模型显示与客户端语种/配置语种/标准字段回退 |
| 标签、发布说明、插件文档、表单选项 | 标签部分更新、完整表单 store、Hub 版本字典、文档 DTO | 标签、changelog、文档组件和 SurfaceRenderer |

## 当前验证与边界

- 最终后端定向回归 **25 个文件、221 项全部通过**，覆盖内存、SQLite 与独立 PostgreSQL schema。技能部分翻译更新补充回归（含保留其他语种、冻结与发布）2 个文件 41 项通过。首次 PG 并行运行曾因共享锁内存不足失败，最终串行完整重跑通过；失败遗留的两个独立 schema 已清理。
- 最终前端定向回归 **12 个文件、85 项全部通过**，包含配置语种修改、隐藏语种/键保留、问题索引重排、SessionStart 逐字段回退及 OCI 入口移除。
- 全仓 `build:server`、客户端类型检查、此次修复范围的服务端/客户端 lint 和 `git diff --check` 通过。早期移动宿主可选参数类型错误在并行工作区更新后消失，本轮没有修改该移动宿主文件。
- 新增后端用例覆盖投影纯函数、显式 spec 优先级、Hub 标签/版本说明、创作发布；验证日志位于 `.local/asset-i18n-repair-verification/`。
- 真实桌面报告 `passed=true`、`cleaned=true`、`pageErrors=[]`，覆盖保存/重开、发布安装、真实共享会话中英文显示、两级回退与宿主重启。使用当前工作区 Vite 和 API、独立 SQLite/附件/cookie/用户目录/钥匙串，不调用真实模型或外部 Hub；不是发布安装包、Windows 或在线 Web 部署验收。完整报告见 `.local/asset-localization-acceptance/report.json`。
- 除已验证路径，不声称外部市场中任意第三方资产实例或生产历史数据已逐条验收。没有改写历史不可变发布内容，也未运行生产迁移。

## P1：配置编辑器浅合并会阻断翻译编辑并丢失其他语种

位置：`src/client/shared/authoring/agentWorkflow/components/ConversationalConfigPanel.tsx:212-228`。

`onValuesChange` 把局部 changed 对象交给 commit。编辑英文名称时 changed 仅包含 `i18n.translations.en.name`，commit 的顶层展开覆盖了完整 i18n，随后 `assetLocalization(values)` 因 defaultLocale 缺失抛出 ZodError。修改回退语言同样会丢掉 translations。不是缺少某种语言后正常回退的问题。

即使只修改标准字段，`form.getFieldsValue()` 默认只返回注册字段；编辑器只注册中英文 name/description。整个 i18n 被替换时，已有法语等其他语种以及 summary 等未编辑键消失。复现已确认 `fr.name` 和 `en.summary` 变为 undefined。

建议：从完整源字典与表单完整值生成更新，按 locale/field 合并局部改动；不要用 changed 顶层覆盖嵌套对象。补真实配置面板中编辑翻译、改回退语种、仅改普通字段及保留未编辑键的测试。

## P1：配置面板主动删除整个 conversation

位置：同文件 `254-255` 行。

commit 先构造包含 greeting、suggestedQuestions、i18n 的 conversation，随后无条件删除 next.conversation。真实组件中把标准欢迎语改为 `Updated greeting`，onChange 输出的 conversation 已不存在。翻译、推荐问题和已有 followUp 同样不能由这条路径保留。该删除逻辑在本轮国际化变更前已存在，但新加入的翻译控件没有处理它，仍然影响当前交付。

建议：保留经过统一契约验证的 conversation；覆盖保存、重新打开、发布及实际会话展示。

## P2：创建智能体/工作流入口没有贯通 i18n

位置：`apps/api/src/agent-platform.ts:138-153`、`apps/api/src/workflows.ts:393-404`；`packages/plugins/src/builtin/agents/platform/src/service.ts:74-77` 和 `workflow-service.ts:83-86`。

HTTP 路由只向服务传 name/spec 等字段，忽略根级 i18n。即便直接调用服务传入 i18n，未显式提供 spec 时，defaultAgentSpec/defaultWorkflowSpec 仍只接收标准名称，生成的权威 draft.metadata 没有翻译。记录行虽然有字典，编辑、发布使用的 spec 不含它；创建指纹也不包含这些翻译。

复现：分别在内存存储创建 `{name, i18n}` 的 Agent/Workflow，然后 getDraft，两个 metadata.i18n 均为 undefined。

建议：明确创建输入中的展示字段与 spec.metadata 的优先级，合并后再校验、计算指纹、保存记录和草稿；HTTP 层完整转交规范化字典。

## P2：智能体首页接口丢弃会话翻译

位置：`apps/api/src/agent-center.ts:109-114`。

对已发布 spec.conversation 的投影只复制 greeting 和 suggestedQuestions，遗漏 i18n。使用 Fastify inject 请求真实路由，源 spec 有英文欢迎语及问题翻译，但响应 conversation.i18n 为 undefined。即使修好编辑器，SessionStart 的回退解析器仍无法从该接口得到翻译。

建议：在公共 conversation DTO/类型与投影中保留经过验证的 i18n，继续排除非公开执行配置；增加发布到实际首页消费的接口测试。

## P2：技能商店搜索覆盖上游统一 i18n

位置：`packages/plugins/src/builtin/skills/service/src/hub-client.ts:373-391`。

hubSearchRowWire 已接受 i18n，但 toSummaryItem 忽略 row.i18n，重新把 defaultLocale 固定为 zh-CN，只从旧 assetName/assetNameEn 等字段组装字典。使用新的 name/description/i18n 格式的上游响应时，英文翻译和配置语种均消失；列表与详情采用不同处理，可能出现同一资产不同显示。

复现：注入本地响应（不发真实网络请求），上游 defaultLocale=en 且有英文 name/description；搜索结果只剩 defaultLocale=zh-CN 和标准字段。

建议：以已提供的统一字典为权威，仅在需要适配旧外部字段时补缺，不覆盖新字典。补搜索→详情一致性测试。

## P2：插件 summary 转 description 时未转换翻译键

位置：`apps/api/src/cordis-plugin-views.ts:243-248`，同文件 installed 投影 `315-323` 有相同模式。

内置插件字典保存 summary 翻译，投影给智能体选择器/安装 DTO 时只把标准 summary 赋给 description，字典仍是 summary。前端读取 description 时先命中非空标准中文，无法使用英文 summary。

复现：Office 插件经 bundledPluginCatalog → cordisAgentItems 后，英文 description 返回“在 Document 中创建、检查和修改 Office 文件。”，而字典中已有英文 summary。

建议：在语义一致的字段投影处同步映射各语种键，或者保持原字段并由消费方读取正确字段；避免全局用不相关的 summary 覆盖独立 description。

## 复现与边界

- 后端 4 个复现用例分别覆盖 Agent/Workflow 草稿、真实首页 HTTP 投影、Hub 搜索转换、真实内置 Office 插件投影，全部复现预期保留断言的失败。
- 前端 3 个复现用例覆盖表单完整字典保留、单字段翻译修改，以及真实 ConversationalConfigPanel 的欢迎语提交，全部复现失败。
- 使用内存服务、Fastify inject、注入的本地 Hub 响应与 jsdom。未写日常数据库、未调用模型、未请求外部 Hub。
- 临时测试文件已从正常测试目录移除，源码和输出保存在 `.local/asset-i18n-review/`。复现源码原位置分别为 `tests/asset-i18n-review-scratch.test.ts` 与 `src/client/shared/assetI18nReviewScratch.test.tsx`；相对导入按这两个位置编写。
- 未把遗留类型名、历史摘要读取或未被调用的辅助分支本身当作缺陷。以上是实际链路遗漏，不代表其他尚未覆盖路径已经全部通过。
