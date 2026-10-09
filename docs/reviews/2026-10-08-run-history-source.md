# Run 历史来源独立读取

日期：2026-10-08。承接来源批量读取与 Session 轻量证据，减少 Context 对完整执行记录的依赖。

## 契约和实现

新增 `RunHistorySource`，只包含 Run ID、tenant / workspace、提交主体、完整封存 Session 上下文，以及绑定的主体和工具。`RunStore.getHistorySource` 是可选能力，由内存及 PG 实现；它不返回 driver state、预算、usage、模型绑定、输入 prompt 或其他历史输入。它是来源证据，不是恢复执行的检查点，也不替代当前执行状态的独立校验。

Office v1/v2 投影和采用复核优先使用这个端口；不支持该能力的适配器仍通过原 `getRun` 读取。已实现端口返回 null 或抛错时直接拒绝，不回退到可能不一致的完整记录。读取后明确核对请求 Run ID、范围、主体和 Session，继续经过 SessionEvidenceReader 的当前成员、条目、原始调用和领域权限复核。API / worker 现有实例传递会自动使用 PG 能力，无需新增配置。

完整封存 sections 仍由数据库每次读取，不从调用方传入内容替代，也不仅依赖存储的 digest 字符串。这样即使有人改写 sections 却保留原 digest，投影采用仍会因原始证据不匹配失败。没有增加跨组装缓存。内存和 PG 返回的来源视图独立克隆，调用方不能通过返回值修改内存存储。

## 验证

8 文件 85 项通过：run-history-source、run-history-source.pg、office-history-context、office-history-facts、context-history-adoption、native-history-context、session-evidence、production-execution-wiring。

新增测试覆盖：

- 内存及真实 PG 的小视图与完整 Run 的字段投影一致；执行数据 canary 不出现在来源视图中，完整封存内容保留。
- 优先使用新端口，旧端口兼容；新端口缺失记录、错误 Run 身份或读取异常不能被 getRun 回退掩盖。
- 原始 sections 改变但 digest 不变时，新读取能够看到变化，采用校验拒绝；缺少绑定和历史字段的旧记录保持缺失语义。
- PG 在随机隔离 schema 迁移并验证后清理，没有写共享业务表。

后端构建、工具 TypeScript、相关 ESLint、架构边界、格式与 diff 检查通过，保留既有基线提示。

## 指定会话只读对照

Session `01a11244-38a8-713e-ab82-4bbf669872a0`，调用 `01a11620-74d4-74fa-bd1a-846292269c21`。两边均使用现有账本/文档批量端口和 Session 轻量证据，仅切换完整 Run / 历史来源读取。固定 Office v2、相同新回源工具声明、pool max=1，执行组装加额外采用复核，无模型调用或业务写入。

脚本 `.local/token-memory-review-20261007/replay-office-history-run-source.mjs`；报告 `.local/token-memory-review-20261007/office-history-run-source-replay.json`。

| 指标                          | 完整 Run | 历史来源 |
| ----------------------------- | -------: | -------: |
| 查询次数                      |       39 |       39 |
| Run / Office scope 查询组耗时 |  4806 ms |  3705 ms |
| 组装加额外复核总耗时          |  7585 ms |  6351 ms |
| 最终中立输入字节              |   598275 |   598275 |

最终输入 SHA-256 均为 `607498a7f4a3a442be0eb73e6c327dc1f8523cd06f6336bdf90268b04afa21ae`。此次总耗时约减少 16.3%，是单次只读回放，不是 P50/P95 或生产保证。查询时长包括连接池等待，不能相加推导数据库执行时间。

封存历史本身仍占主要返回体，原始回执也仍完整传输。下一阶段应基于完整来源证明设计精确读取，不能通过删掉必要校验继续缩短耗时。真实供应商质量、token / 缓存 / 费用，以及在线验收仍未完成；本批没有迁移、服务配置调整或远端服务操作。
