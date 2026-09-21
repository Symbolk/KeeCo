# C01 第三轮：统一校验人工条目和决定证据

第二轮20项测试由Codex独立通过，局部变量作用域、源码变更与删除路由的普通 entries 分支已改善。下面两个新反例仅在内存复制现有账本后调用 validateLedger，fresh发现使用当前真实仓库，均 errors=[]。

1. 任意普通条目改 explicitly-unsupported，填 statusReason='test only'、unsupportedDecision={source:'docs/verification/DOES-NOT-EXIST-review.json',approvedBy:'someone',scope:'this endpoint'}，不存在的决定来源仍通过。决定 source 至少须是可解析、存在、受限于仓库的可审阅证据（含片段时解析定位），严格验证字符串形状及批准范围；不能仅检查三个truthy字段。校验器不能证明人已批准，应在报告区分“证据完整性检查”与“人工批准事实”，不要把机器通过冒充授权。
2. 往 manualEntries 追加以下记录仍通过全部校验：key='GET /review-phantom'、method='GET'、matchPath/path='/review-phantom'、status='accepted'、node={locator:'apps/api/src/DOES-NOT-EXIST.ts:1',route:'/review-phantom'}、evidence=[{kind:'acceptance',ref:'docs/verification/DOES-NOT-EXIST.md',command:'never executed',result:'failed',sourceDigest:'garbage'}]、gaps/needsReview空、origin='review fixture'、note='test only'。原因：后续文件、fresh路由和digest校验只遍历 entries。人工端点也必须校验真实Node/部署实施依据，不能豁免。无法由Node发现覆盖的部署端点需要明确类型和实际可检查的实施定位/证据，尚无证据就不能accepted。

验收结果应为明确成功的结构化记录（例如 result 的退出码与成功判定），不是任意truthy值；摘要须正确形状且绑定被验证的实施源码。加“人工条目虚构实施/缺证据/错误摘要/失败结果”反例，普通 entries 也适用失败结果规则。引用路径应先检查规范相对路径和realpath闭包，避免证据检查顺便读取任意外部文件。不要为让fixture通过创造假的批准文档在真实仓库，只在临时fixture创建明示测试证据。

保留既有人工历史与未迁移范围，重生成账本、定向test/lint/type/format、更新报告；不修改前端/业务/根配置。旧普通entries通过仍不是整账本验收。
