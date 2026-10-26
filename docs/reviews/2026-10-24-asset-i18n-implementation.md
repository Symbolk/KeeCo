# 统一资产 i18n 实施与验收

> 后续复查发现的 6 项已修复，并补齐同类遗漏、HTTP/SQLite 回归和隔离桌面端到端验证。以下为首次实施记录；当前覆盖矩阵、复验结果及全仓构建限制见 [修复与复验](2026-10-24-asset-i18n-followup-review.md)。

2026-10-24，当前工作区源码；承接[初始审查](2026-10-24-asset-i18n-contract-audit.md)和[统一契约](../plans/2026-10-24-asset-i18n-design.md)。不是远端部署、安装包或生产数据验收。

## 已实施

所有本次盘点的资产类别统一使用标准字符串字段和 `i18n: { defaultLocale, translations }`：插件、技能、智能体、工作流、模型，以及工具展示、标签、节点、表单选项、会话引导、发布说明和插件文档。执行名称、包坐标、模型调用标识与翻译分开。原生对象遵循自己的协议；不把 Agent Plugins 的名称正则错误套用于 A2A、MCP 或模型标识。

- 标准插件使用 `extensions["cn.ac.tlaic.keeco"].i18n`；标准 Skill 使用 metadata 内的 JSON 字符串。插件技能和 MCP server 组件提取单一字典中的自身前缀，再进入目录与安装投影。原生工具、内置智能体/技能、编程和会议技能、创作工具沿用统一显示契约。
- 前端共享解析器按字段选择：客户端精确/基础语言 → 配置精确/基础语言 → 标准字段。缺失与空白翻译均回退，名称还可用已有稳定 key 兜底。缓存保留原始对象，切换语言不会把一次渲染的文本写回源字段。
- 编辑器分开编辑标准字段、配置语种和翻译；保存合并保留其他语种。表单、工作流节点、建议问题和发布说明携带各自的翻译上下文。
- API、SQLite/PostgreSQL 存储、模型偏好与企业模型投影携带 i18n。迁移备份真实可变记录；PostgreSQL 0306 迁移把旧字段对象转为标量并加入 i18n。新技能清单采用 v4，按固定键序计算摘要，避免 PostgreSQL JSONB 重排改变校验结果。
- 公共校验 schema 不含变换，能安全导出工具 JSON Schema；规范化和表单 undefined 清理由单独函数执行。创作工具的新写入只接受字符串标准字段。

## 测试数据与历史数据

“历史发布包”指已有资产版本内容及执行快照，不是 EXE/DMG。用户明确测试数据可清理且无需兼容：本次测试夹具直接更新到统一结构，隔离验收结束清理数据库、附件、浏览器目录和钥匙串身份。没有扫描日常库猜测哪些记录是测试数据，也没有删除用户资产。

真实旧记录仅在迁移和不可变摘要校验入口读取旧格式；已经执行的发布内容和绑定摘要不原地重写。新增发布、工具输入和目录输出使用统一结构。

## 验证

- 后端 TypeScript 构建、客户端类型检查通过。
- 主定向回归 23 个文件共 205 项（旧目录断言更新后补跑通过）；另验证 Cordis 目录的隔离 PostgreSQL 链路。测试涵盖逐字段回退、空白、区域语言、部分更新、标准清单/未知扩展、内置资产、模型、标签、创作发布、SQLite 重开、PostgreSQL 隔离 schema 迁移与备份、JSONB 摘要和 MCP 投影。
- 前端共享解析/编辑器/模型显示、SurfaceRenderer 与 SkillsHubPage 共 7 个测试文件 65 项通过，包括对已生成展示视图再次切换语言时仍保留原始 displayName/key 的回退。
- `scripts/acceptance/asset-localization.mjs`：真实 Electron + 工作区 5173，验证语言切换、共享编辑器保存、空白翻译按配置语种再按标准字段回退、完整重启恢复；`passed=true`、`cleaned=true`、无 pageErrors。
- `scripts/acceptance/bilingual-followup.mjs`：验证默认模型与语音模型 API 保留 i18n、原生菜单与宿主语言保存、清除浏览器语言后重启恢复；`passed=true`、`cleaned=true`、无 pageErrors。不调用模型提供方。
- 范围 lint 的服务端检查通过；客户端仍有 `flowgramNodeRegistries.tsx` 原有循环节点私有 scope 代码的 4 处 `any` 报错（107/112 行），未将其算作 lint 通过。

本机证据位于 `.local/asset-localization-acceptance/` 与 `.local/bilingual-followup/acceptance/`。不代表 Windows/安装包、在线 Web 后端或远端市场全部资产实例已验收。迁移已在隔离数据中验证，未执行生产迁移。
