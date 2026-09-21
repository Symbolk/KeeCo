# P21a 第二轮审查：PostgreSQL 持久路径

2026-09-19。Codex 独立复跑四文件 117 项通过，日志
`/tmp/keeco-p21a-independent-current.log`。第一轮四项问题已获得限定证据。
继续同一 session，以下是源码与候选 SQL 直接不一致的缺陷，尚未运行 PG：

1. `platform_branding_assets.revision` 定义为 NOT NULL、无 DEFAULT。
   `PUT_ASSET_SQL` INSERT 列表不含 revision。首次上传必触发非空约束错误，
   因为 ON CONFLICT 分支不能补首次 INSERT 的必填值。请明确首次为 1、
   后续递增，并在真实 PG 测试中覆盖首次上传与替换。
2. `platform_branding_profiles.login_story_lines` 定义为 `text[]`，
   `updateProfile` 却给 SQL 参数 `JSON.stringify(command.loginStoryLines)`。
   JSON 数组文本不是 PostgreSQL 数组字面量。对齐旧契约与存储选择，
   覆盖空数组、中文、多行、引号/反斜杠及更新后读取；勿靠内存测试证明 SQL。
3. 对其他 PG 字段、DEFAULT、NOT NULL、audit 同事务、tags usage 聚合逐项
   互查，避免只在报告中写“互查一致”。真实数据库测试至少覆盖 profile CRUD、
   资产 revision/替换失败保持原字节与审计回滚、标签并发大小写冲突/partial更新、
   usage 可用与不可用来源、关闭连接后重建服务读取。

写入范围保持原卡，可新增 `tests/branding-pg.integration.test.ts` 和
`tests/tags-pg.integration.test.ts`、独占测试辅助文件，候选 SQL 仍不占迁移号。
数据库用显式测试配置/独占临时 schema，默认不读取 `config/local.yaml`；
不得访问旧库/public 数据、TRUNCATE 共享 schema、运行迁移或启动共享 PG 检查。
你负责写测试及修复，实际 PG 执行由 Codex 串行完成，报告给精确运行入口。
禁止依赖环境变量提供服务配置；测试所需额外 npm 依赖先报告，当前不增加。

`app.ts`、identity、model-gateway、agent-platform 仍为 E01 写入范围，
不要为了接线越界修改。后续生产权限、host 权威、API 注册与模型 tagRefs 仍待
单独集成；本轮通过不等于整张 P21a 完成。保持已有 117 行为及原前端契约。

请同时核对 Cordis 释放是否等待在途操作：只设 closed 并让在途自行完成，
不能证明 pool 所有者随后关闭前已完成。若此处确有未等待的在途写入，
补真实延迟事务测试并让插件 dispose 等待其拥有的调用收敛，不关闭注入 pool。

## Codex 后续真实 PG 探针

上述源码审查之后，Codex 启动全新临时 PostgreSQL 17.10 集群，Unix socket
仅在本任务 mktemp 目录内（目录 0700），不监听 TCP、不接共享数据库。
原候选 SQL 可创建并种子初始化。通过实际 `PgBrandingStore` 调用确认：

- profile 更新 SQLSTATE **22P02**：JSON 数组不是合法 PostgreSQL text[]。
- 首次 asset 写入 SQLSTATE **23502**：revision 为 NULL，违反非空约束。

日志 `/tmp/keeco-p21a-pg-independent.log`。第一版探针在 pool 上单次 SET
search_path，错误后换连接导致一次 42P01；这是探针配置问题，已改为连接启动
options 固定 search_path 后得到上述 23502，不计作产品缺陷。
临时集群仅供此反例证明；不代表完整 PG、域授权或审计集成验收。
