# 业务能力编译与会话联调

2026-10-27，当前工作区实现，未发布。承接 [架构复核](2026-10-26-business-system-creator-architecture.md)，不将通用框架交付等同于任意业务系统已经适配。

## 实现

自然语言任务沿用共享会话、能力发现及原生 Run；`/business-system` 保留为可选快捷入口。`keeco-business-web` 通过 Cordis 生命周期装配工具。业务浏览器继续使用已有 Browser Use 资源、真实画面、操作事件、接管与授权。

`business_web_workflow` 负责观察、分析、编译、参数绑定、只读核验和导出；`business_web_execute` 只执行固定计划的下一步。前者的输入结构不能承载动作推进，后者保留外部效果授权。工具内以实际参数再次验证调用权限，兼容单次授权摘要。

静态分析使用 HTML、CSS、JS/TS AST 解析器，记录控件、选择器、事件、函数及路由等有界事实。项目源码经现有项目文件端口逐页授权、固定读取版本；不执行源码或获取其导入依赖。动态分析保存真实 DOM 观察引用和控件证据。编译校验来源、参数引用、唯一目标及独立业务结果断言，缺少证据时拒绝生成可执行版本。

分析、不可变计划版本、参数、浏览器资源、执行游标和验证结果保存在会话所属 SQLite 中；这是领域产物，不是另一个任务调度器。服务端执行固定计划，拒绝跳步和并发重复推进。未知效果须只读核对，恢复不会自动重做提交；宿主重启将未结算步骤标为待确认。修订不继承旧版本的验证结果。

右侧工作区增加能力草稿资源标签，后台发现不抢占已打开的业务页面。展示版本、输入、步骤、成功条件、实测结果和分析来源；“在会话中修改”带回草稿及版本。读取失败保留重试，导出失败不被轮询覆盖。历史版本展示自己的目标与验证状态。关闭标签不取消任务。

只有经独立结果核验的版本可以导出 Skill。生成指令使用共享执行工具，每次复用仍需观察、编译和验证；历史通过不替代本次结果。导出指令可交给现有 Creator 保存为私有技能草稿，继续使用原有测试及发布机制。本轮没有自动安装生成的原生插件。

## 验证与证据

**证据纠正：**先前自制业务页面和确定性模型的截图，只证明测试装配及面板展示，不证明 KeeCo Agent 能自主完成现有业务系统的编译与产物生成。用户指出这一差别后，新增 `scripts/acceptance/business-agentic.ts`，使用已授权真实模型、生产 KeeCo 应用页面及其实际源码，走原生会话、Browser Use、插件内置 Skill 和 Creator。目标应用在独立 SQLite 中运行；不是用户外部业务系统验收，也没有编写替代 HTML 页面。

插件内置指南位于 `authoring-guidance/skills/business-system/SKILL.md`。普通技能创建指南对要求业务页面编译的任务引导加载它，不要求输入斜杠命令。业务工具使用顶层 operation 参数，各操作仍按独立严格 schema 校验；状态回执提供下一阶段及真实版本、执行游标，模型负责依据实际观察生成契约和修订方案。

真实调用暴露并修复：可选字段默认值泄漏导致 guide 被拒绝；Creator 目录中的 Zod `~standard` 非枚举运行时元数据导致原生工具拒绝 JSON 返回值；普通技能创建缺少业务编译分流。目录现在仅投影 JSON Schema 数据，不放宽参数或原生工具结果校验。新增目录回归检验真实指南、编译 schema 和完整返回值均可跨越原生 JSON 边界。

验收要求加载内置 Skill、保存真实源码分析、编译执行通过、导出该版本，并检查保存 Skill 的指令与此导出逐字一致。直接保存普通浏览器操作说明、只看见浏览器画面或只有产物 ID 均不计通过。真实模型失败记录保留在 `.local/business-agentic*`：包括嵌套参数错误、工具发现参数冲突、绕过编译直接创建普通技能，以及目录错误；不得将原生 Run 的 succeeded 状态等同于业务编译验收通过。

### 真实模型最后一轮：未通过完整验收

**后续修正（用户否定擅设次数限制后）：**已删除共享验收模型转发器硬编码的 30 次总调用限制，以及业务验收入口固定 10 分钟退出。业务领域内额外的分析 16 次、修订 10 次、执行 20 次及步骤尝试 128 次限制也已删除。任务仍服从现有 Run 的明确预算、授权、取消和失败处理；本功能不再叠加这些隐含总次数／总时长限制。下列 30 次中断记录属于修改前的失败证据，保留原样，不代表当前行为。移除限制不等于业务验收条件遗漏及完整产物交付问题已经解决。

报告：[business-agentic-discovery/report.json](../../.local/business-agentic-discovery/report.json)，`passed=false`、`cleaned=true`。真实模型为已有授权的 Kimi-K2.7-Code，目标是隔离运行的生产 KeeCo 插件市场，输入为普通自然语言，无斜杠命令，也没有预置模型回复或编译契约。

- 已加载内置 business-system Skill；Browser Use 实际打开并观察应用页面。
- 已经插件保存 MarketPage.tsx / MarketPage.css 静态分析和同一页面的动态证据。
- 模型经过参数修正，生成一个编译版本；执行与独立核验通过，并实际导出指令。
- **业务目标没有完整覆盖：**用户任务要求读取插件“名称和说明”，模型最终契约只核验了说明段落。因此这次通过只证明这一段落条件成立，不能视为任务成功。验收脚本已补充名称与说明覆盖检查。
- **没有保存对应 Skill：**真实模型达到本轮调试传输的 30 次调用上限；原生 Run 表现为模型 HTTP 502，调用记录明确为 `acceptance_model_call_limit`，不能误称远端提供商故障。报告中创建产物数组为空。

修复后目录／Creator 回归 37 项通过，最终目录、业务执行及真实浏览器组合回归 12 项通过；所改文件 ESLint、差异空白检查通过。最新全 API 构建受到 `packages/automation/src/server.ts` 的 `resourceActors` 类型及相关隐式 any 错误阻断；不是本轮修改文件，未改动它来掩盖失败。全 tools 类型检查仍存在桌面窗口、会议、工具可见性和默认插件用例的既有错误；本轮涉及的浏览器组合授权桩已补齐返回类型。

目前仍需解决模型生成计划的目标完整性、参数纠错消耗和端到端可靠性，不能宣称“通用能力已调试完成”。右侧实际画面可见；操作历史目前记录编译步骤，不等于所有探索动作的完整录像。

- API 项目引用构建、客户端类型检查、相关文件 ESLint 通过。
- 业务契约、持久执行、插件组合与目录回归 79 项通过；随后新增分析工具不能执行动作的回归，持久执行文件 6 项通过。包含未知效果恢复、权限撤销、并发与重复推进、虚构目标拒绝和输入回显不能充当业务成功。
- 真实 Chromium 隔离页面：静态 HTML 分析、动态观察、编译、错误成功条件导致验证失败、修订后用两组参数通过，再导出。`KEECO_AUTHORING_REAL_TESTS=1` 定向用例 2 项通过，其余 3 项未选择。
- 完整本机原生 Harness：自然语言输入、工具发现、真实浏览器、编译、两组参数验证、导出并通过 Creator 保存原文 Skill、会话隔离及重启恢复通过。模型是确定性协议夹具，不是真实外部模型。
- `scripts/acceptance/business-workflow.mjs` 使用真实隔离执行结果与生产面板：键盘重试、旧版本选择及导出、准确返回修改上下文、390px 和刷新恢复通过；`.local/business-workflow/report.json` 为 `passed=true`、`cleaned=true`。该报告自身只覆盖面板。
- 完整会话浏览器验收 `KEECO_BUSINESS_SESSION_UI=1` 通过：真实登录态连接隔离宿主、右侧草稿自动发现、两组验证结果、切换浏览器看到真实网页画面及 4 条已核验动作、返回会话带入草稿 ID、刷新恢复、1440px／390px。`.local/business-session/report.json` 为 `passed=true`、`cleaned=true`、`fullSessionUI=true`、`errors=[]`。首次测试未配置隔离 Vite 的本地来源别名，被已有来源限制拒绝；补充测试专属别名后通过，未放宽产品鉴权。
- 前端草稿、页签、操作记录与资源注册 24 项通过。

测试使用临时 SQLite、独立附件、cookie、浏览器 profile 和页面服务；结束关闭自有服务及清理临时数据。没有覆盖日常模型、品牌或登录配置。

本地运行只读核验：桌面托管 API 的 cwd 为当前 KeeCo 工作区，现有 `scripts/dev.ts` 与 Vite 保持运行；8080 的 `/health/ready` 返回 SQLite ready，页面仍使用 Vite，且能读取本轮实际 `BusinessWorkflowPanel.tsx`。未切换到发布快照。

全仓边界检查仍有原先 5 项：Cordis loader 与 external-agents 的环境变量规则、memory 的两处客户端至后端导入，以及一条过时基线记录。未扩大修改范围或调整基线掩盖失败。

## 复现

使用仓库要求的 Node 24，先构建当前源代码：

```sh
node_modules/.bin/tsc -b apps/api
node_modules/.bin/vitest run tests/interaction/business-workflow.test.ts tests/interaction/business-web.test.ts tests/interaction/compose-plugin.test.ts tests/plugins-builtin-modules.test.ts
KEECO_AUTHORING_REAL_TESTS=1 node_modules/.bin/vitest run tests/authoring-local-execution.test.ts -t 'compiles actual|tests business contracts'
KEECO_BUSINESS_SESSION_UI=1 node_modules/.bin/vitest run tests/local-creator-harness.test.ts -t business-system
node scripts/acceptance/business-workflow.mjs
```

## 尚未证明的范围

静态解析提供候选事实，未完成任意前端框架的业务规则还原、跨页面状态图推导或服务端语义验证。目标仍以唯一 role/name 为边界，同名歧义会停止；完整 DOM、同来源及现有浏览器支持范围继续适用。

本轮没有用户实际外部业务系统的验收；真实模型在生产代码的隔离实例中仅取得上述局部证据，完整任务未通过。没有云端执行装配、独立生成原生 Cordis 插件、历史画面录像、专用调试暂停按钮或自动局部修复策略的验收。修订工具及重新验证已可用，模型自主生成和修复方案的质量仍需继续验证。
