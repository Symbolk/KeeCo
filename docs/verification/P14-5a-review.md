# P14-5a 独立审查：保留生产宿主边界

Codex 已独立复跑六文件 / 32 项通过；公开 package 入口 create/open/export 原样字节探针通过。根 references 已登记，package.json 已新增 ./node-host 独立公开子路径，保持主入口纯计算依赖闭包。这些不是完整本批验收，以下继承旧 TS 内核的问题需要在本批修复。

1. **ZIP 本地名称与中央目录不一致可污染保真输出。** 正常 PPTX 加入未知 ppt/safe.bin，只把等长 local header 名称改成 ../evil.bin，中央目录仍安全。openDocument→setNotes→writeZip 成功且 certificate.status=preserved，输出保留危险本地名称。readLocalRecord 只检查签名/长度。须验证本地路径并与中央名称一致；核对 flags/method 及适用的 size/CRC/data descriptor，不 raw-copy 未验证记录。新增完整编辑反例和合法未知部件逐字节保留正例，不能通过重写所有部件损失保真来修复。
2. **批准资产映射必须覆盖公开命令。** createNodeHost() 无 approvedAssets 时，insertImage 的 imageBase64 分支仍可成功。Codex 已进一步核查旧生产 Go runtime/service.go:1209：明确拒绝 command["imageBase64"]，并要求合法 assetId；不能把裸 TS 的遗留入口当成生产可用能力。公开命令应要求 assetId 经 host.asset 读取批准字节，拒绝 imageBase64（含同时给 assetId）及未批准 ID；类型/验证/执行均保持一致。保留现有合法批准资产成功与格式拒绝测试。不新增 Document/API 或远程读取。
3. **XML 宽节点二次复杂度。** xml.ts 每属性 attrs.some 判重无数量上限；40,000属性约429KiB耗1.77s，80,000属性约869KiB耗8.27s，均正常通过深度限制。用 Set 判重，增加明确的单元素属性和解析节点预算，在继续分配前拒绝；行为测试验证上限，避免单纯脆弱耗时断言。保留合法 namespace/复杂 OOXML 支持，记录新边界。

当前全量入口曾在你的源码发现 unused kind/relatedPart/visuals/root、控制字符正则和多余转义等 lint 错误；这些可能仍在收尾，交付前须定点 lint/typecheck/prettier 全通过。不得削弱 XML 输入检查来避开 lint，可用局部有依据处理。日志 /tmp/keeco-takeover-current-check.log。

只修改原 P14-5a 范围。继续完成原卡的算法、来源摘要、保真和安全测试及报告；旧宿主的完整图片解码/总输入输出预算/可中断执行等未来接线边界如实保留，不把这次纯内核迁入当成 16 工具或多格式完成。
