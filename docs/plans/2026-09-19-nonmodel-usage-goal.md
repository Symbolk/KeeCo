# 非模型调用计量完整目标

2026-09-19 13:00。负责人 Codex office_review。P21b 根验收已 37/37，
含五项隔离 PG；当前 WebSearch 源码冻结给独立审查。本目标补齐真实计量接点。

唯一写窗：packages/usage/src/**、新 packages/websearch/src/usage.ts 及其
index.ts 导出、新 tests/nonmodel-usage*.test.ts、新
tests/integration/nonmodel-usage.test.ts、docs/verification/nonmodel-usage.md
及 nonmodel-usage-schema.sql。不改 WebSearch service/network/auth 或其他包、
API、bootstrap、根 metadata、历史迁移和前端。业务实现由本 owner 完成。

读取 README、architecture、既有 usage/model-gateway 计量与 P21b 报告，
在既有 usage 权威扩展明确非模型事件与查询，不伪造 modelId、token 或费用。
保留已有模型请求计量/账单语义；非模型事件具备 tenant、可信 user/service
subject、request/event identity、service/action、实际 request/byte 数、结果与
时间。确定性幂等、异内容冲突、租户隔离、非法值拒绝；memory 与 PG 一致。
不将 WebSearch 当成新独立账单系统，不在领域服务导入 app 或协议 SDK。

提供可直接注入现有 WebSearchUsagePort 的真实 adapter，验证真实领域请求
到持久计量接口的链路；失败/取消已消耗的请求与字节也须诚实表示，不能以
零 token 掩盖。若原 WebSearch 事件不足表达必要事实，先向 root 给出精确
接点，与独立审查协调写窗再改，不自行碰冻结文件。

实现有界、可恢复的幂等记录/故障行为；按既有 ledger/outbox 模式决定合理
增量，不复制第二框架。模型旧接口、报表和成本聚合保持兼容，非模型无定价
不能自动计费。编写模型回归、非模型重投/冲突/跨租户/失败恢复、真 WebSearch
适配测试；PG 重开、并发去重和原子性用独占随机 schema，由 root 串行运行。

作者只跑 memory/自有 loopback、包级类型、定向 lint/format；不跑 PG、全仓
check、不读取真实配置/秘密、不操作生产数据、不提交发布。Node24 固定PATH。
不停止在接口声明：自主完成实现、验证、修复和可集成报告，缺口精确说明。
