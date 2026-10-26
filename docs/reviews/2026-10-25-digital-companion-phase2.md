# 数字分身第二阶段验收

日期：2026-10-25。计划：[第二阶段实施](../plans/2026-10-25-digital-companion-phase2.md)。

## 已交付

设置入口为“设置 → 数字分身”（`/settings/companion`）。任务执行、跟随账号默认/固定模型通过真实 API 保存，重开恢复；冲突保留编辑内容，只有明确“放弃修改并重新读取”才替换表单。设置页直接提供交心和工具授权入口。切换账号后使用独立查询键与表单实例。

交心可按用户主动提交执行原生任务。独立模型进入原生 Session/Run 绑定，显式会话模型优先；任务工具限于规划、追问、本会话获准材料、结果及技能正文。能力授权、审批、预算和模型授权仍由既有权威校验，启用开关不会自动授予工具权限。配置版本封入来源 input，提交、运行账本及两种原生工具入口复查。暂停后拒绝后续任务工具；重新启用不能复活旧版本任务。已经发生的效果或正在进行的模型请求不能据此宣称已撤回。

SQLite/PG 通过同一关系端口、H2H 策略、路由和共享 Session UI 执行业务；新增 SQLite 关系适配保留服务器分配的账号和会话 ID。本地已移除实际补齐的 `personalCompanion` 不可用标记。`personal-local` 仍作为既有宿主启动实现/协议名称保留，本批没有新建产品模式、账号类型或业务页面。其他业务能力的装配差异未在本批全部消除。

账号认领复用现有身份材料和双端证明。新增分身引用适配保留原会话 ID、历史与原设置证据；同步迁移本机个人待办、已有模型路由设置，沿用原默认模型迁移。目标数据冲突先拒绝，不覆盖。认领后分身暂停，后续启用重新核验权限。来源账号按原身份流程退役、会话令牌撤销，历史映射和审计保留；本机数据不自动上传。实际用户的 default 账号未被修改或认领。

## 验证结果

| 检查 | 结果 | 实际范围 |
| --- | --- | --- |
| `tsc -b apps/api` | 通过 | 相关后端及依赖编译 |
| `npm run typecheck -w @keeco/client` | 通过 | 当前前端类型检查 |
| 9 份后端测试 | 35 项通过 | 配置、原生执行、认领、SQLite Run/Session 回归 |
| 2 份前端测试 | 17 项通过 | 新设置保存/恢复/冲突/不可用态及设置导航回归 |
| 相关 ESLint / 新文件 Prettier | 通过 | 本批列明文件；未声称全仓 check 通过 |
| `scripts/acceptance/companion-settings.mjs` | 通过 | 当前工作区 UI、独立 SQLite、1280px/390px、保存与刷新、冲突、键盘暂停、无横向溢出 |

后端测试文件：`companion-settings.test.ts`、`companion-settings-composition.test.ts`、`companion-settings-isolated.pg.test.ts`、`companion-execution.test.ts`、`companion-policy.test.ts`、`companion-claim.test.ts`、`remote-account-claim.test.ts`、`personal-local-run-store.test.ts`、`personal-local-run-binding-port.test.ts`。

原生执行测试经过真实 SQLite 宿主、Session 提交、Run 绑定及模型 HTTP 协议，验证分身模型和显式会话模型覆盖，实际调用已授权 `agent.plan` 并读取成功回执。模型回答为本机协议夹具，不代表真实模型质量。PostgreSQL 在独立 TEST schema 中执行完整迁移、真实 API 与关系装配，并验证账本在暂停后拒绝旧配置版本；未声称在线服务器实测模型调用通过。

认领测试覆盖正常执行及身份合并后中断、宿主重启恢复，核验相同分身会话 ID、个人待办、项目文件可继续版本化写入、默认模型和分身配置保留。额外用例验证迁移前冲突拒绝、活动配置迁移后暂停、原记录证据保留和重复执行不重复迁移。

浏览器最初发现父级和页面重复主标题，以及窄屏下控件挤压说明文字；分别采用共享设置布局的标题状态和 Appearance 容器断点修正。当前桌面/窄屏截图已人工查看。证据位于 `.local/companion-phase2/report.json`、`desktop.png`、`mobile-width.png`，报告为 `passed=true`、`cleaned=true`。

测试清理后再次读取确认：相关临时目录 0、`companion_settings_*` 测试 schema 0。没有向日常数据库写入测试数据，没有更改本地运行配置、发布、提交或调用真实办公服务。

## 边界

P2 是手动任务执行闭环。后台检测、通知消费、Skill 生成首页、独立设备之间的数据同步和执行交接尚未交付；未开放这些功能的可编辑设置。未验收真实模型质量、企业模型实际撤权、在线 Web 部署、桌面安装包及原生移动端。两台独立数据库仍需后续同步能力，账号认领不等于全量数据同步。
