# M01a：迁移/退役资产账本及可执行扫描校验

请实际编码并交付账本与独立测试，不停在规划。Codex 管架构审查；其他工具在执行 E01/C01/D01/P25a，禁止交叉改动。先读本仓 AGENTS、README、architecture，主计划 P22/P23 和 docs/plans/2026-09-19-migration-status.md 最后一节。旧仓 /Users/zhpeng/workspace/projects/code/company/TongminLAIC-AI-Platform 仅源代码只读，不读真实配置、密钥、实际数据库或文件卷。

## 独占文件

- scripts/migrate-data/ 下新 TypeScript 或 .mjs 扫描/账本校验工具。
- docs/migration/{table-coverage,tool-coverage,writer-coverage,file-source-coverage}.json。
- docs/migration/cutover-runbook.md、retirement-register.md 初版。
- docs/migration/asset-inventory.md、data-mapping.md。
- tests/migration/ 独立 fixture/测试及 docs/verification/M01a.md。

不改 E01 的业务包/API/SQL、C01 的 API inventory/coverage/边界脚本、P25a 的协议文件、D01 部署、根 manifests/lock/tsconfig、前端或其他主计划。不改旧仓。无 HEAD，禁止 reset/clean/commit。依赖/runner 接根的具体要求写报告交集成人。

## 已核实线索（请以源码再验证）

- backend/cmd 23 个 main.go；全旧仓 56 个 main.go、24 个 go.mod，含生产、插件、示例、fixture；不能当作生产制品数。
- backend/migrations 416 个 SQL 文件；CREATE/DROP/RENAME/条件 DDL 不能简单合计为活跃表数。复杂或动态项标 needs_review，不伪造解析准确率。
- backend/internal/bootstrap/apiprocess/bundle.go 有 16 处显式 backgroundTasks 注册，含条件项；另有 orchestration/module.go 的附件解析恢复、gateway 的 AsyncLLMPayloadCapture、platform/harnessintegration/control_store.go 的模式租约写入、请求级异步写入。诊断 observer 单列，不与业务写入方混算。
- agentdataize 是一次性 plan/apply CLI，packageconformance 是检查 CLI；修正现有“worker”误分类。
- 文件源线索：orchestration/integration/attachmentfs、apiprocess/plugin_bundle_storage.go、pluginruntime/integration/distribution/store.go、codestore/filesystem/store.go、pluginhost/integration/httpauthority/handler.go；Office/code-workspace 的卷和输出只查源码/示例，禁止实际卷遍历。

## 交付行为

1. 稳定排序、可重复扫描旧仓的 Go module/main/cmd、迁移文件与可静态解析表生命周期、明确和隐藏 writer、文件存储源。每条有稳定 ID、源路径/符号/定位/文件摘要、类别/领域、运行形态、目标处置、证据与未确认项。所有扫描候选保留，不因暂时无法映射而省略。
2. 账本区分扫描事实与人工确认。处置 migrate/replace/archive/retire-proposed/unresolved；状态 discovered/mapped/implemented/fixture-verified/isolated-rehearsed/production-verified/retired。本任务不能自行批准 retire，也不能将现有同名包当作已迁移。表与字段映射记 ID/FK/decimal/密文/字节策略、来源生命周期、目标证据与缺口；不知道则明确未知。
3. 校验器发现重复稳定ID、来源/摘要不匹配、悬空目标证据、未解释新扫描差异、漏掉明确范围则非零退出。允许有记录的 unresolved，但不能静默接受缺行。源根显式参数，不隐式遍历 HOME、配置或运行卷。无 Go 工具链依赖，自有维护代码只有 Node/TypeScript。
4. 临时 fixture 正反例：新增/删除源入口、同名不同 module、迁移 create→rename→drop、复杂 SQL 标待核、后台 writer 分类、篡改来源摘要、重复 ID、危险源根/输出路径、不稳定排序。通过破坏证明校验真实拒绝，不只断言常数个数。
5. cutover-runbook/retirement-register 提供单写、停接收/排空、对账、中止、回滚及 Node 已产生新数据后的恢复分歧模板；生产时间/责任人/阈值未知标未冻结。记录旧写入方关闭验证方法，不执行停机/切流/删除。
6. 准确登记当前身份迁移只覆盖部分表且 tenant/email 策略不足、模型四表导入缺快照/批次 checkpoint/schema 标识符校验、默认导入脚本直接读 local.yaml apply 的风险。本批不调用或修正这些业务脚本，后续 M01b 在 E01 释放 model-gateway 后实现专属隔离演练；不能宣称 P22/P23 完成。

只运行自己的内存/临时目录测试，确认 Vitest 是否收集嵌套测试；不跑全仓 check/test/format，不触共享 PG。Node24 /Users/zhpeng/.nvm/versions/node/v24.18.0/bin。报告精确命令、输入摘要、真实计数口径、覆盖与残留。JSON/日志不含凭据、密文或生产个人数据。
