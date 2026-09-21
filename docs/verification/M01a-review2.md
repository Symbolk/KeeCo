# M01a 第二轮审查：迁移链来源不能混合

继续本任务。Codex 已独立复跑 migration-ledger 37 项通过；源/输出的既有与未创建路径 alias 反例已拒绝。以下是新发现的账本真实性问题，需要修复后重建账本及报告，不能把当前候选数量作为验收结论。

## 已复现：影子目录改变生产表生命周期，并制造不存在的来源路径

独占临时 source 放两份 SQL：

- `backend/migrations/0001_live.sql`：`CREATE TABLE product_rows (id text);`
- `.snapshot/backend/migrations/9999_shadow.sql`：`DROP TABLE product_rows;` 加 `CREATE TABLE shadow_only (id text);`

运行 buildLedgers 后，`table:product_rows` 被标 dropped 且 needsReview=false；shadow_only 来源竟被写成 **不存在的** `backend/migrations/9999_shadow.sql`，实际文件位于 .snapshot 下。原因：loadMigrations 接收所有 migration 目录，事件只保存 basename，buildTableLedger 将全部历史按表名合并，来源路径再硬拼 backend/migrations，findMigrationDigest 只按 basename 找第一份。

## 必须保持的行为

1. 完整保留来源的 repository-relative 路径、迁移集合/作用域和摘要。同名文件不同目录不能共用身份；不能硬拼不存在的路径或按 basename 取摘要。
2. `backend/migrations` 的生产迁移序列与 .snapshot/.local/.codex-docs-release、fixture、插件独立数据库的序列分别建模。其他候选可保留并标为待核，不能混入同一生产生命周期；不能简单隐藏其他候选。未知作用域应 unresolved/needsReview。
3. 给上述影子 DROP、同名迁移不同内容、影子独有表、不同模块同名表写负向/分离测试。检查真实路径存在且摘要对应正确文件；历史链不能相互污染。
4. 当前 parser 说明排除 CREATE TABLE AS SELECT，且只匹配语句首行。对于尚未支持但明显包含 DDL 的迁移片段，要留 unresolved 候选/迁移级 review 项，不应静默丢失。不是要求本批实现完整 SQL 引擎，而是不能把无法解析当作不存在。源读取应限定代码/明确的 migration SQL，勿读取任意目录中的数据 dump SQL。
5. 重生成四份 ledger，更新文档计数口径。源码账本仅是 migration 候选/历史，不是实际数据库存活表快照。

另外，manual-overrides 对旧 `tlaic-build-plane` 不得暗示继续保留 Go 第一方运行服务。本项目所有第一方后端和维护工具需 Node/TS，未决的是所需能力和 Node 替代切片；外部基础设施依赖与自有 Go 业务进程必须区分。

只改原 M01a 范围；根配置/其他编码任务/旧仓不动，零数据库访问，继续定向测试和交付报告。
