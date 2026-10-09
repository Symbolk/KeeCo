# 历史来源复核的批量读取

日期：2026-10-08。范围：Session 历史调用与 Office 文档版本的精确读取。默认历史策略仍为 full；没有改变记忆召回、模型路由或证据采用规则。

## 实现边界

给 `RunLedgerPort` 增加可选 `loadCorrelationsBatch`，给 `DocumentStore` 增加可选 `readRevisionMetadataMany`。旧适配器继续使用原单项接口；批量能力由存储适配器提供，不要求 Harness、Context 或 Memory 绑定到 PG 实现。DocumentHost 包装保留关闭后的准入拒绝与在途调用排空。

PG 每批最多 256 个精确引用。Session reader 先核验 Run 属于当前 tenant / Session 且不是 child，再读取对应 `(runId, callId)`；不会把两个 ID 列表当作笛卡尔组合。并发 getCall 共用本次组装的批量读取，新 reader 重新读取，不增加跨组装缓存。未选择的调用不触发查询；批量适配器返回不属于请求的记录或重复记录时拒绝。原生未完成调用仍优先于旧版成功回执，不能借批量读取恢复成“已成功”。

文档读取仅返回指定 owner、documentId、version 的提交元数据，不返回文件正文。返回位置与请求一一对应，包括重复引用；版本非法、缺失或结果不完整时整批失败。采用方逐项核对 actor、文档 ID、版本和摘要，并保留读取前后的 Office 权限检查。Session 成员、历史下界、audience、原始调用参数和回执、条目前后复核均保留。

## 验证

10 个文件共 95 项通过：新增 source-read-batches 7 项及隔离 PG 1 项；session-context-reader、session-model-messages.pg、session-evidence、office-history-context、office-history-facts、native-history-context、context-history-adoption、production-execution-wiring 共 87 项。

- 单元覆盖 257 项分批、重复与空集合、错误批量适配器、权限读取中撤销、新快照读取新回执、原生未完成调用优先、DocumentHost drain。
- 独立随机 PG schema 跑完整迁移后，对比 20 个允许 Run 及 child / 其他租户 / 其他 Session：批量与原接口结果一致，允许集合一次只需 3 个查询。核验相同 callId 在不同 Run 的精确配对，以及 257 个文档版本引用只用 2 次查询。测试后删除自己的 schema，不操作共享业务表。
- 后端构建、工具 TypeScript、相关文件 ESLint、架构边界、Prettier 和 diff 检查通过；保留现有 Fastify / plugin-loader 基线提示。

## 指定会话只读回放

Session `01a11244-38a8-713e-ab82-4bbf669872a0`，历史模型调用 `01a11620-74d4-74fa-bd1a-846292269c21`。脚本 `.local/token-memory-review-20261007/replay-office-history-batches.mjs` 使用只读数据库连接、pool max=1、同一当前 Office v2 Composer，分别提供仅单项端口和批量端口。每种路径均执行组装及额外一次采用复核，没有执行模型或写工具，没有修改已有 Run 绑定。

最终报告 `.local/token-memory-review-20261007/office-history-batch-replay.json`：

| 指标                         | 单项端口 | 批量端口 |
| ---------------------------- | -------: | -------: |
| 查询次数                     |      102 |       39 |
| 文档版本元数据查询           |       48 |        3 |
| 账本调用查询                 |        9 |        3 |
| 旧调用查询                   |        9 |        3 |
| 投影回执 / 历史事实          |   16 / 4 |   16 / 4 |
| 中立模型输入 UTF-8 JSON 字节 |   598275 |   598275 |
| 本次组装加复核耗时           | 13586 ms | 12829 ms |

最终输入 SHA-256 均为 `607498a7f4a3a442be0eb73e6c327dc1f8523cd06f6336bdf90268b04afa21ae`。查询减少 63 次（约 61.8%），输入内容保持一致。另一次未分组计时的对照为 13763 / 12872 ms，查询次数和输入大小相同。

批量路径的查询计时中，Run / Office scope 组约 4.53 秒，Session items 组约 5.63 秒；文档元数据组约 42 ms。查询计时含连接池等待，并行查询的时长可能重叠，不能相加当作总时长，也不能据此断定数据库执行本身消耗了相同时间。当前证据只支持继续排查大记录读取和传输，不能声称已满足生产延迟目标。

## 未完成

没有测 P50/P95、并发负载或真实模型 token / 缓存 / 费用。回放仍用 60 秒策略超时；组装加额外复核总耗时也不能直接当作单次默认 10 秒校验是否达标的证明。Run 与 Session 条目完整读取、真实供应商质量对照和在线验收仍待推进。

本批没有新增迁移；共享环境 0204–0212 迁移及本地在线验收的既有阻塞未解除，没有停止远端 runtime owner 或切换发布目录。
