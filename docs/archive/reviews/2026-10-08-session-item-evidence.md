# Session 条目的轻量证据读取

日期：2026-10-08。承接历史来源批量读取，优化网络传输与反序列化，不改变完整历史、模型策略或工具回执权威。

## 来源契约

`SessionProjectionStore.readItemEvidence` 是可选的精确批量端口。每项只返回 Session / item 身份、类型、父项、版本、水位、audience、Run / call / tool 标识、历史来源序号，以及整个源条目的不透明指纹。PG 与内存实现均支持；旧适配器继续 `listItems` 并在进程中生成同一语义的视图。

`SessionEvidenceReader` 在读取原始账本和领域授权之前、之后，重新读取这些证据视图并比较。正文仍从原始调用账本校验，指纹只检测期间的条目漂移，不授予权限，也不能替代工具回执。当前 Session 成员、历史下界、audience、Office 原资源权限、原始参数与回执的校验均保留。

PG 每批至多 256 个去重 item ID，不通过分页截断请求集合。数据库计算整行 JSON 的 SHA-256，并只向应用传回必要字段。因此即使未增加 revision / throughSeq 而直接改写了被省略的 payload 字段，后置比较仍会失败。数据库仍需读取并散列原始内容，优化的是返回体，而非声称避免了数据库存储读取。

内存与旧接口回退对完整 `SessionItemView` 计算 SHA-256。不同存储的指纹不要求相等；同一次证据读取不能混用两种表示。替换适配器返回重复、外 Session、未请求项或空指纹时拒绝采用。新一次组装始终重新读取，不增加跨请求缓存。

## 验证证据

10 文件 98 项通过：session-item-evidence、session-item-evidence.pg、session-evidence、office-history-context、office-history-facts、context-history-adoption、native-history-context、production-execution-wiring、source-read-batches、source-read-batches.pg。

新增用例验证：

- 原始 payload 含大正文时，返回视图不含正文且小于 1 KB；重复、空集合和缺失项符合契约。
- 轻量及旧接口回退两条路径均保留来源读取中撤销、隐藏字段漂移检测。
- 真实 PG 隔离 schema 中，请求超过 1000 个精确 ID 仍完整分批；tenant / Session 隔离、来源序号回退一致。
- 未增加 revision 而修改正文时，元数据不变、指纹变化；删除后无法继续读取。
- 原生及普通 Context 采用清单、领域历史视图、原始回执和生产装配回归通过。

后端构建、工具 TypeScript、相关 ESLint、架构边界、格式和 diff 检查通过。既有 Fastify / plugin-loader 基线提示未改变。

## 只读实际会话对照

Session `01a11244-38a8-713e-ab82-4bbf669872a0`，历史调用 `01a11620-74d4-74fa-bd1a-846292269c21`。对照两边均采用上一批的账本与文档批量读取，仅切换 Session 条目完整读取 / 轻量证据端口。同一 Office v2 策略、回源工具声明、pool max=1，分别执行组装加额外采用复核。没有模型调用或业务写入。

脚本与报告分别为 `.local/token-memory-review-20261007/replay-office-history-item-evidence.mjs`、`.local/token-memory-review-20261007/office-history-item-evidence-replay.json`。

| 指标                     | 完整条目 | 轻量证据 |
| ------------------------ | -------: | -------: |
| 查询次数                 |       39 |       39 |
| Session 条目查询次数     |        6 |        6 |
| Session 条目查询累计耗时 |  5299 ms |   187 ms |
| 组装加额外复核总耗时     | 13031 ms |  7597 ms |
| 最终中立输入字节         |   598275 |   598275 |

最终输入 SHA-256 均为 `607498a7f4a3a442be0eb73e6c327dc1f8523cd06f6336bdf90268b04afa21ae`，仍为 16 项回执投影、其中 4 项历史事实。此次总耗时约减少 41.7%，只代表单次只读回放，不是 P50/P95 或生产延迟保证。查询计时含连接池等待，并行查询时长可能重叠。

剩余主要读取开销是 Run / Office scope 组（此次约 4.9 秒）及旧调用回执组（约 1.7 秒）。当前 Run JSON 约 979 KB，其中封存上下文约 771 KB、driver state 约 200 KB；后续需拆分历史来源读取契约，不能简单以省略封存内容取代原始证据校验。

没有新增迁移或更改本地服务配置，没有操作远端 runtime owner。共享环境迁移、在线验收、真实供应商质量与 token / 缓存 / 费用对照仍未完成。
