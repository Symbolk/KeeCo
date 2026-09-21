# C01 第四轮：人工端点必须匹配完整路由身份

Codex 独立运行 boundaries、boundaries-api-coverage 和 migration-ledger，3 文件 / 84 项通过。但下述独占临时 fixture 仍返回 `errors: []`，不能据此接受人工端点：

- 实施源码只有 `app.post('/api/public/v1/login', ...)`。
- 人工条目声称 `DELETE /api/public/v1/login`，`implementationKind: 'node-route'`，指向该真实源码，附真实源码 SHA-256、存在的 fixture 证据和 `{ outcome: 'pass', exitCode: 0 }`。
- 当前 `manual-implementation-unbacked` 只比较路径；POST 被用来背书不存在的 DELETE。literalAnchors 的字符串存在也不能证明某方法已注册。

请校验方法、规范路径及实施定位属于同一条实际发现的路由。WS/升级处理若只能通过 anchor 发现，须有明确的专用实施证据分类，不能让任意字符串给 HTTP 路由背书。`implementationKind` 必须严格枚举，未知字符串拒绝。普通与人工条目的 key/method/matchPath 应保持一致。

只在原 C01 文件范围补行为测试与修复；保留人工历史，不删未迁移项，不改业务或前端。机器只验证证据完整性，不能宣称证明人工批准。通过后更新 P19 报告。
