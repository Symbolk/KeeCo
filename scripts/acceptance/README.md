# 验收数据隔离

验收数据不得写入日常使用的 KeeCo 数据库。测试租户、唯一名称、禁用资源或测试完成后恢复部分字段，都不构成数据库隔离。

历史 `p19-live-batch*.mjs` 与 `standard-mcp-live.mjs` 曾直接连接共享 API，残留账号、智能体、插件、模型及配置；现在由导入守卫在任何网络/数据库操作前拒绝执行，源码仅保留为历史断言参考。不要移除守卫后继续在共享环境运行。

可用隔离入口：

- `npx tsx scripts/acceptance/market-standard-browser.ts`
- `node scripts/acceptance/published-agent-browser.mjs`
- `node scripts/acceptance/reply-feedback-browser.mjs`：4315 端口的回复反馈验收，预置已完成回复；使用输出的测试账号登录，验证评价菜单、原因多选、提交和刷新回读，结束时发送 SIGINT/SIGTERM 清理。
- `node scripts/acceptance/session-recovery-browser.mjs`（检查点恢复：已结束对话种子、独立 cookie/附件目录，退出自动清理）
- `tests/` 中自行创建并清理独立 schema 的集成测试。

以上浏览器入口读取 `.local/test-database.yaml`，为每轮创建随机 schema，并在退出时删除。新增验收必须拥有完整生命周期：独立 schema、独立附件目录、独立 cookie 名称、关闭模拟服务、成功/失败/信号退出时清理。不能将 `config/local.yaml` 或共享 `keeco` schema 作为写入目标。

清理存量数据应先备份，再核验来源与关联关系，并通过精确记录清单执行；不能仅凭“测试”等关键词删除用户的真实内容。
