# P14-5a 第二轮：验证原始 ZIP 名称再做规范化

第一轮整改在进行中，继续完成所有旧算法测试与报告。Codex 对当前已增加 local/central 对比的源码又复现一个同源边界缺口：

- createPresentation→openDocument，parts 增加 `ppt/safe.bin`，经 zipFromParts 得到合法包。
- 把 local header 和 central header 两处等长名称同时从 `ppt/safe.bin` 改为 `/tmp/bad.bin`。
- 当前 openDocument→setNotes 成功，输出仍含原始 `/tmp/bad.bin`，certificate.status 为 preserved。

原因：assertSafeZipName 先 normalizeZipName（剥离开头斜杠、转换反斜杠），再检查安全性；两份原始名称相同仍不代表原始名称安全。必须在规范化前拒绝绝对路径（含正/反斜杠开头）、驱动器/UNC/控制字符/NUL/路径穿越等不合法原始名称，再保证两份名称严格一致。这里关注不会把危险 ZIP raw record 传播给其他消费者，不涉及本机实际解压。保留合法未知OOXML/raw ZIP记录，不重写正常未修改entry来掩盖。

将正反两个header一致但绝对路径的完整编辑反例加入回归，测试原始名称入口（不能只用 zipFromParts 生成器，因为它可能先规范化），也覆盖反斜杠根路径与NUL。原第一轮 local/central 不一致、XML资源预算、批准assetId边界全部保留。

Codex 已新增 branding/tags 两个独立workspace元数据，与你无文件交集；你的本包 tsconfig/root reference/./node-host 导出已经由Codex登记，不改根配置。继续原定点门禁，不跑PG/全量。
