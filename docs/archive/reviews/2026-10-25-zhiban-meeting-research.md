# 知伴命名与会议未决问题跟进验收

日期：2026-10-25。首批实现，未发布安装包或更新公共云部署。

## 已实现

- 主要会话、首页、手机导航、独立设置和通知入口使用「知伴」；新建个人助理会话采用新标题。保留账号、companion 路由、权限及历史数据，不重写用户旧标题。
- 在会议录音条启用本场「知伴跟进」，后端保存，重新打开恢复；默认关闭。最终纪要覆盖全部已保存转写且包含未决问题时，自动提交一个共享会话原生研究任务。没有显式行动项也能触发研究候选。
- 自动输入记为 meeting-research 服务来源及实际代表的人，不伪造用户手动发言。研究使用本次整理模型、ask 模式、只读工具白名单，最多 16 次调用、单调用最多 2 次尝试、10 分钟。
- 研究读取本会话问题/原文与可用附件，以补充分析回到原会话；不改写纪要、创建待办、发送回复或调用公共搜索。
- 提交前保存唯一 token；未知提交结果重试同一 token。准备/提交失败保留纪要和启用设置，提供重试。已经进入原生账本的任务沿用原生恢复；提交前进程退出的窗口仍需重试入口或工具重放恢复。
- 账号、会议版本、覆盖范围和启用代次共同约束来源。SQLite 执行/宿主账本与 PostgreSQL 执行账本调用共同检查；关闭、重新录音、后续纪要/转写及新采集中断使旧工作失效。

## 实际验证

后端 8 个文件共 33 项相关测试通过；前端 4 个文件共 32 项通过，共 65 项。修复后重复运行的测试不重复计数。

- `tests/local-meetings.test.ts`：独立临时 SQLite，自动触发、默认关闭、非最终状态不触发、无问题不触发、同工具回执去重、提交未知响应重试、重启、成员拒绝、准备失败恢复。
- `tests/meeting-research-native.test.ts`：独立真实本地宿主和模型协议夹具。最终纪要触发真实 Session 队列与 Run；实际调用证据读取工具并成功结束，核对绑定工具/预算、未改写纪要、重复更新仅有一个输入、关闭后原生 revalidation 拒绝。模型输出是确定性夹具，不代表真实研究质量。
- `tests/meeting-research-policy.test.ts`：两种存储编码下的版本、覆盖、启用代次、账号、模式和损坏 stamp；普通会话不读取会议表。这不是 PostgreSQL 实例的新增运行验收。
- `tests/meeting-task.test.ts`、`tests/session-meeting-evidence.test.ts`、`tests/meeting-evidence.test.ts`、`tests/companion-notifications.test.ts`、`tests/companion-system-notifications.test.ts`：原生提交、证据授权及通知回归。
- 前端 `MeetingControls`、`CompanionSettings`、`DesktopHome`、`WorkspaceMobileNav`：开关真实状态、失败重试、名称入口和相关现有路径。
- `scripts/acceptance/meeting-research.mjs`：独立数据库/附件/cookie，1440 桌面与 390 窄屏；键盘启用、API 持久化、刷新恢复、503 保持已保存状态及重试关闭。最终报告 `passed=true, cleaned=true`，截图与报告位于 `.local/companion-meeting-research/`。测试数据已清理。窄屏观察到标签折行，已收敛为不拆分名称并复验。

服务端构建、客户端类型检查、本批后端与入口前端 ESLint、定向 diff whitespace 检查通过。当前 4310 服务工作目录为本工作区，`/health/ready` 返回 ready=true/database=sqlite；8080 返回 Vite 页面。未调整日常配置或在日常库注入测试实体。

## 未通过及未验证

全仓 tools 类型检查报告 99 项错误，涉及现存 tags 多语言类型、构造接口、其他测试及脚本；没有本批新增会议研究文件错误。全仓依赖边界检查报告 13 项未通过，位于未修改的 external-agents/native-running 及飞书/腾讯会议前端依赖路径。本批未放宽检查规则或新增豁免，不能宣称全仓检查通过。

未完成真实会议/真实模型质量验收、新增 PostgreSQL 实例运行验收、安装包验收及公共云发布。当前跟进限定本会议获准证据和附件；外部资料查证、会中增量发现、跨会议关联、长期职责驱动、全局检测频率/预算接入属于下一阶段。已发生调用不能撤回，已交付历史分析不会被伪造为后续会议结论。

日志：`/tmp/keeco-zhiban-{build,tests,final-tests,regression,client-types,client-tests,lint,final-lint,client-lint,boundaries,tools-types,browser}.log`。实现计划见 [会议研究首批实现](../plans/2026-10-25-zhiban-meeting-research.md)。

后续已完成后台恢复、首页入口及隔离独立 Worker 验收，更新结果见 [会议全链路第二批验收](2026-10-25-zhiban-meeting-flow.md)；以上首批状态保留为历史记录。
