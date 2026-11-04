# Highlights 首版修复实施计划

目标：修复审查 R1–R9 及附加边界，交付自动发现、人工控制、三层汇总和可回源 UI 的个人闭环。

架构：来源授权在分页、计数和详情之前统一执行；新增事务内发现队列，使用既有权威资源 ID 与事件键作为幂等索引，Highlight 实体仍由 newEntityId 分配。记忆派生失效与源变化同事务处理，发现任务可重试、不推进失败事件；人工字段不被自动更新覆盖。

技术：TypeScript、PostgreSQL、Fastify、React、Vitest、现有统一模型网关。工作区包含其他未提交工作，保留并局部修改，不切换本地服务目录。

1. 修复前端编译阻塞；核对 contracts 和来源授权，补齐列表/详情/写入/计数/分页的一致性。
   - 文件：packages/highlights/src/service.ts、packages/contracts/src/highlights.ts、apps/api/src/highlights.ts、src/client/app/session/*Highlight*。
   - 验证：客户端 typecheck；隔离权限、历史范围、撤权写入、隐藏恢复、分页与并发取消测试。
2. 新增事务队列和派生治理，替换轮询游标。
   - 文件：migrations/0233_highlights_reliable_discovery.sql、packages/highlights/src/discovery.ts、apps/api/src/highlights-analyzer.ts。
   - 验证：快速连续修改、重复事件、失败恢复、跨会话/租户、预算、审批续授/撤销/到期、人工标题、遗忘清理。
3. 补全来源关系、发现状态与控制。
   - 文件：记忆命令可信会话来源、highlights routes/contracts/service。
   - 验证：会话记忆事件回源；多依据权限交集；开关/重试；真实模型有限样例质量评价。
4. 统一重点卡片、个人和项目列表交互。
   - 文件：SessionHighlightsCard、HighlightsPage、ProjectViews、highlightsShared、useSessionHighlightsCount、ArtifactCard。
   - 验证：保留分页与焦点、显示真实标记者/观点状态、类型轻量筛选、来源详情/深链、文件标记、编辑与恢复、窄屏/键盘。
5. 隔离集成与浏览器验收，清理并记录结果。
   - 文件：tests/highlights-isolated.pg.test.ts、客户端 Highlights 测试、scripts/acceptance/highlights-browser.mjs、docs/reviews/2026-10-11-highlights-completion.md。
   - 使用独立 TEST schema、附件和 cookie；退出清理。构建、相关 lint、隔离集成与桌面/窄屏浏览器通过后，核验当前工作区服务 8080。

实施直接继续，不再就已授权的修复与验收请求确认。报告区分确定性协议验证、真实模型质量评价及未覆盖能力，不将模拟结果称为真实模型验收。
