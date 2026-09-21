# M01b：模型目录隔离迁移与恢复演练

2026-09-19 接续任务，分配给 Cursor 现有 KeeCo P04 会话。
Codex 负责独立数据库执行与集成。本卡推进 P22/P23，不关闭整体数据迁移。

## 所有权

仅修改 `packages/model-gateway/src/catalog/legacy-import.ts`、必要的同目录
`legacy-import-*` 新文件、包 index 的显式导出、
`scripts/import-legacy-models.mjs` 及必要同名声明、
`tests/model-catalog-legacy-import*.test.ts`、
`docs/verification/M01b.md` 和 `M01b-schema.sql`。
不要修改模型解析/派发/凭据服务、identity、API/bootstrap、前端、根配置或历史迁移。
E01 仍拥有执行/技能，P01b 拥有身份权限，P21a 拥有 branding/tags。

## 现状与必须交付的行为

读取 README、architecture、AGENTS、总迁移计划与当前导入器，以及旧仓
`/Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform/backend`
模型四表最终字段与相关迁移。旧仓只读。

1. 当前导入器直接插值 sourceSchema/targetSchema 且逐表 pool.query，
   没有一致源快照或原子批次。严格验证并引用 schema 标识符；禁止源目标相同。
   保持 source 只读；源四表必须来自同一个可验证快照，排序、摘要与变换确定。
2. 默认入口只做 dry-run，必须显式指定 YAML 配置和 source/target。
   不再默认读 config/local.yaml 后直接 apply。禁止环境变量配置或打印密文/密钥。
   apply 必须绑定审阅过的计划摘要；源数据漂移明确拒绝，不能继续覆盖。
3. 实现持久批次/checkpoint 与恢复：批次身份、源摘要、变换版本、计数、状态，
   事务内写目标与进度。中断后可恢复，重复执行不重复授权、不产生半批可见状态。
   不把 CLI 内存计数当恢复依据；候选新表 SQL 交 Codex 编号集成。
4. 完整保留 providers/models/routes/grants 的 ID、FK、作用域、状态、数组、
   JSON/decimal 字符串和凭据密文字节，不解密、不重新封装。对源软删除行、
   目标额外行、冲突数据、悬空外键必须显式报告规则，不能默默丢弃后称全量对账。
   legacy protocol 推导以旧最终 registry 为准，不为绿测试修改协议行为。
5. 输出可审阅的字段/行摘要对账与 counts，避免泄露敏感值；导入成功必须有
   目标重读证明，不能仅返回已循环条数。支持失败回滚、断点恢复、幂等和漂移拒绝。
6. 编写真实 PostgreSQL 隔离演练测试，使用显式 .local/test-database.yaml 的
   连接和随机独占 source/target schema，维护所有权并清理。不用 public，
   不碰既有共享表、不执行全库 TRUNCATE、不连接旧生产库。

## 验证规则

编码者只运行静态/纯内存/受控回环测试，禁止执行 PG 和全仓 npm run check。
即使 .local/test-database.yaml 存在，也必须过滤 PostgreSQL 测试；实际 PG
由 Codex 串行执行。不要读取真实 config/local.yaml、凭据或生产数据。
Node 命令均使用 PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH。
禁止提交、发布、安装新依赖、改变其他智能体文件。

报告分别列出代码完成、纯测试证据、待 Codex PG 验证、待生产切换事项。
不使用跳过或假返回让迁移看似成功，不把四表切片作为 P22/P23 全部交付。
