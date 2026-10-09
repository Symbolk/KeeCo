# 个人经验索引状态与重建入口

日期：2026-10-08。范围：在既有分页召回和派生索引之上，补齐独立账号的维护入口；没有新增数据库迁移或模型调用。

## 实现

- 中立 `ExperienceIndexInspection` 返回版本覆盖状态和总数、当前版本数、缺失数、过期数。它与重建端口、候选检索端口分离，可替换索引实现。覆盖完整不等于经验已审核、来源可读或本次任务可以采用。
- PG 状态读取用一个语句快照统计独立账号下的 head 与索引版本；空目录为 ready，缺失或版本落后为 fallback，失效账号拒绝读取。只返回计数，不返回主题、正文、来源或其他账号标识。
- `ExperienceIndexService` 在读写前后核验账号身份，同一实例内同账号的重叠重建合并为一个在途操作，其他账号独立。失败后可重试；关闭拒绝新调用、向在途操作发送取消信号并排空，再释放数据库。
- `GET /api/v1/account/experiences/recall-index` 和 `POST /api/v1/account/experiences/recall-index/rebuild` 仅从登录身份解析独立账号。POST 严格接受空对象，拒绝注入所有者、范围或记录正文；切换企业上下文不改变维护范围。响应为 private, no-store。
- `/profile/experiences` 新增按需展开的“经验检索维护”：显示计数、刷新状态、显式重建。重复点击受到限制；响应丢失显示“未能确认”，允许先刷新再安全重试；读取失败不继续把旧覆盖数据显示为当前状态。账号切换销毁旧面板，旧请求结果不显示给新账号。

重建继续使用 0211 的元数据派生表、账号写入锁、每批 100 条和全事务提交。不改写原始记录/版本、不重新审核、不新增经验、不调用模型；每次采用仍复核记录使用范围与来源权限。无需企业管理员介入。

## 验证

本次 9 文件 57 项测试通过（后端 7 文件 43 项、前端 2 文件 14 项），覆盖核心维护服务、隔离 PG、实际 API 账号认证与 React 交互，并回归经验召回、运行时装配和账号注销。具体命令：

```sh
npx vitest run tests/experience-index-service.test.ts tests/experience-index.pg.test.ts tests/personal-memory-experiences.pg.test.ts
npx vitest run tests/memory-experiences.test.ts tests/personal-experience-context.test.ts tests/production-execution-wiring.test.ts tests/account-closure.pg.test.ts
npm run test:client -- app/pages/memory/PersonalExperienceIndexPanel.test.tsx app/pages/memory/PersonalExperiencePanel.test.tsx
```

新增验证包括：空目录与缺失/版本过期统计、其他账号隔离、关闭账号拒绝、外部 owner 参数无法改写归属、重复重建不改动任何经验 head、相同账号并发合并、失败清理、身份变化后不返回结果、服务关闭排空、懒加载、网络失败重试和切换账号后的响应隔离。

前后端构建、工具与前端 TypeScript、改动文件 ESLint、格式和架构边界检查通过。保留既有 jsdom 伪元素、Fastify 废弃配置、第三方 eval 与较大构建分包提示。

## 边界

这是覆盖状态及同步重建入口，没有持久化维护作业进度、后台定时重建或跨实例请求合并。取消在 PG 操作间检查，不声称能立即打断正在等待的 SQL。大目录的事务耗时和锁竞争尚未做生产规模验证，覆盖统计也仍需检查账号 head。

没有增加 tokenizer、语义检索或真实 token 节省证据。共享迁移未执行；本轮实测 8080 仍返回 502，4310 无监听，真实浏览器/API 联调尚未完成。数据库验证均在隔离 schema 中执行，没有绕过现有共享运行锁或停止远端服务。
