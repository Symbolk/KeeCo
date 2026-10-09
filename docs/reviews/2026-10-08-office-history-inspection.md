# 历史检查回执的可回源视图

本轮新增显式 `office-history-v3`，在 v2 的历史写入事实之上支持已结算历史 inspect 回执；组合策略 `office-combined-v2` 同时保留原有当前 Run 策略。API 和 worker 均注册，旧策略与 full 行为保持兼容。

## 语义与边界

- 保留原始工具调用与全部参数，不将 inspect 转成执行摘要。文档 ID、版本、digest、format、后续读取指令及未知回执字段仍在模型视图中。
- text / code / markdown / docx 的已知 `metadata.text` 可以改为精确回源引用。分页、搜索范围、partial、matchesTruncated、起止位置等标记保持完整，不能推断为整份文档已经读完。
- 已知 `office.commands.v1` PPTX inspect 结构且 sourceDigest 匹配时，保留页面列表、slideId、页面其他字段及未知元数据，将 elements 与 notes 作为省略字段。每个省略字段携带 JSON 值摘要，数组另带元素数。精确正文与编辑坐标仍需回读完整回执或检查当前文档。
- 原生 `result.value` 包装和其中诊断字段保留。未知格式/协议、无效结构、失败、候选、受限选区，以及无法减小实际编码大小的视图不采用。
- 回执和执行账本不变。Session 身份、历史可见起点、audience、领域来源与版本继续复核；最终发送和恢复重新验证原始来源并重建视图。引用不授予权限。
- 当前 Run 的 inspect 保留原样；本轮也没有把搜索命中等未知嵌套结构整体删除。默认策略不因此升级。

## 原始长会话的只读对照

Session `01a11244-38a8-713e-ab82-4bbf669872a0`，调用 `01a11620-74d4-74fa-bd1a-846292269c21`。历史中 10 条 inspect 回执共 34215 UTF-8 字节；新的选择规则实际增加 3 条投影，其余保留原文。

| 策略              | 中立请求字节 | 历史投影数 | 合并为历史事实数 |
| ----------------- | -----------: | ---------: | ---------------: |
| full              |       948785 |          0 |                0 |
| office-history-v2 |       598275 |         16 |                4 |
| office-history-v3 |       570626 |         19 |                4 |

v3 比 v2 再少 27649 字节，比同口径 full 少 378159 字节。所有变体使用相同回源工具声明，并执行当前授权及采用复核；没有调用模型或重放写入。字节不是 Token，也不是计费结果。单次组装加复核约 6.6–6.7 秒，不是 P50/P95。

聚合证据与脚本位于 `.local/context-browser-debug/office-history-inspection-replay.json`、`replay-office-history-inspection.mjs`；不在审查文档中复制原始正文。

## 自动验证

7 个测试文件、85 项通过，覆盖普通和原生包装、文本分页、PPTX 页面身份、未知字段保留、较小视图选择、精确回源、来源漂移、权限撤销、篡改采用清单、原生多轮使用及 API/worker 两条实际装配。生产装配测试分别显式选用 history-v3 和 combined-v2。

服务端构建、tools TypeScript、定向 lint、格式及 diff 检查通过。更广的精确编辑、完整阅读、不同模型、更多任务集质量和回源轮次仍需评测；不能根据只读对照宣称系统级成本目标已经达成。

## 本地 Chrome 实际复测

临时在当前工作区本地配置中选择 `office-combined-v2`，保留 30 秒组装时限。在已登录 Chrome 的 Session `01a111e7-2a80-7788-b554-d8a6b8a58104` 中提交与 full 验收相同的只读提示。Run `01a1190b-5dce-714e-802d-b638a8f9710d` 已 succeeded，每轮 ContextPack 均记录候选策略及 8 条历史投影。

实际工具仍只有 `session.office inspect` 与 `agent.finish`。最终回答版本 7、3 页；Document head 的版本、digest 和提交时间均未变化。

| 顺序复测         | 模型轮数 | 各轮输入 tokens       | 输入合计 | 输出合计 | 总 tokens | 账本端到端耗时 |
| ---------------- | -------: | --------------------- | -------: | -------: | --------: | -------------: |
| 前次 full        |        3 | 40628 / 44000 / 44162 |   128790 |      394 |    129184 |       189.1 秒 |
| 本次 combined-v2 |        3 | 31142 / 34520 / 34691 |   100353 |      331 |    100684 |       216.4 秒 |

本次观察到输入少 28437 tokens，但耗时更长。它是同一会话的顺序复测，候选还包含前次会话新增历史，模型与网络延迟也未受控；因此不是固定任务集的 A/B 实验，不能据此推导稳定节省率、P95 或费用收益。两次都先输出普通回答，再用第三轮补调用 agent.finish，冗余收尾轮次仍存在。

完成后已恢复本地 full 配置。聚合账本证据与截图为 `.local/context-browser-debug/inspection-candidate-result.json`、`inspection-candidate-success.jpg`。候选尚未默认推广。
