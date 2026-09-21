# P25b 第三轮：真实 PG 与部署 schema 隔离

2026-09-19，root 在单独 PostgreSQL 17.10 临时集群执行；0700 目录中的
Unix socket，无 TCP、不读取真实配置、不触共享数据库。集群已停止并清理。
review2 编码仍在进行，下述是限定快照，不认定完整交付。

## 已通过的实际证据

- 当前编译包通过原反例复测：8 并发仅 1 wire，内部错误成为 unknown 且公开
  记录不含原错误正文；不同主体 context 不同，非法 task continuation 零 wire，
  斜杠作用域不再碰撞，close 等待延迟账本写入。
  `/tmp/keeco-p25b-review2-root-recheck.log`。
- 本地 HTTP cross-agent 两个 binding；拒绝响应已脱敏。慢流仍 produced=2、
  HTTP 200/body=0，此时 SSE 尚未修完。
  `/tmp/keeco-p25b-review2-root-inbound.log`。
- **真实 PG**：2 个独立 pool/Store，32 并发 record 仅 1 created，32 次 claim
  仅 1 winner 且 sendAttempts=1；异摘要 conflict，另一主体独立 intent，
  outbound 显式 null 清除字段有效。16 并发 inbound 仅 1 created，不同 agent
  独立记录；重建 pool 后持久读取成功。
  `/tmp/keeco-a2a-pg-probe.mjs`、`/tmp/keeco-a2a-pg-probe.log`。
  这是多连接/多实例证明，不是多操作系统进程或真实远端副作用证明。
- 一次四文件测试遇到作者正在修改的 recovery 文件语法状态，3 文件42项通过，
  第4文件未加载；`/tmp/keeco-p25b-review2-root-tests.log`。等待作者收口
  后完整重跑，不能当成稳定56项通过，也不凭半写状态判最后交付失败。

## 必须修复的部署隔离问题

`PgA2AProtocolStore` 所有 SQL 和候选 DDL 固定 `a2a.*`，忽略根配置的
database.schema。当前仓库明确支持同库的独立应用 schema；硬编码全局协议
schema 会让两个不同部署配置共享协议意图，无法按已有基础设施配置隔离。

临时库创建 profile_a/profile_b，两个 pool 分别设置各自 search_path，
同业务输入分别 record：

```text
profileA: created
profileB: duplicate
sameIntent: true
```

脚本 `/tmp/keeco-a2a-schema-probe.mjs`，日志同名 `.log`。没有外部秘密
或真实租户数据。请让协议表遵循现有 storage pool 的 schema 约定，使用明确
前缀避免表重名；或通过验证且由 bootstrap 提供的 schema 配置显式限定。
候选 DDL 与 store 必须一致，不自行创建另一个固定全局 schema，不读取 env。

## 持久化验收补齐

现有 A2A 命名测试均未覆盖 PgA2AProtocolStore。补 `tests/a2a-pg.integration.test.ts`
（本卡授权该新文件）及必要独占 fixture helper：显式测试配置，随机独占 schema，
不操作 public/a2a 或其他共享 schema。覆盖上述并发、摘要、主体/agent隔离、
重开、未知结果不重发及失败/取消事实。新增两个独占 schema 同输入互不影响。
root 负责串行执行，编码者仍禁止任何 PG 与全仓 check。

保持 review2 所有修复和原 P25b 双向完整范围。identity/core/API/其他协议
仍不是本任务文件；候选 SQL 不自行编号，生产接线与服务主体仍单独验收。
