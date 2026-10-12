# 交心完成后正文空白

## 原因与修复

用户报告的第二轮运行已成功生成 44 字回复，模型消息和运行最终输出均保留在生产账本中。最后一步 `agent.finish` 的 summary 与前一条模型消息相同。

前端 `orderedItems` 正确移除了重复的最终输出，但后续 `presentationEntries` 只把最后一个实质条目当作答案。最后条目是完成工具回执，因此原回复被归入默认折叠的处理过程，外面只剩耗时与 token 数。

修复在完成事实中查找同一运行确认的最终文本，只有运行成功、文本与已保存消息相同才将消息展示为答案。消息从过程列表中移出，保持只显示一次；尚未完成的工具操作不会使之前的过程文字冒充答案。复用原有单字段 answer 包装的归一化逻辑，不改变会话、执行账本或计费。

## 验证

- `timelinePresentation.test.ts`、`SessionTimeline.test.tsx`、`sessionReducer.test.ts` 共 106 项通过。
- 新增纯文本/answer 包装重复结算、完成操作之后最终正文可见、未完成操作不提升旧文字的回归用例。
- 前端 TypeScript 与改动文件 ESLint 检查通过。
- 前端测试使用内存中的合成记录，无共享库写入；生产定位仅只读查询用户指定的会话。
- 修复前，独立浏览器标签确认第二轮正文不可见。上线后刷新同一会话，已确认原来保存的第二轮回复正文恢复，处理过程仍折叠；没有重发用户消息或重跑模型。截图保存在本地 `.local/prod-rehearsal-20261011/companion-answer-fixed.jpg`。

## 发布

镜像 `keeco:companion-answer-20261011`，发布清单 `independent-execution-ca208d30f33a`。以本轮已上线的分时计费版本为基础，生产源文件只增加 sessionReducer.ts、timelinePresentation.ts 两个文件的展示修复；保留 DeepSeek-Flash 分时价格支持。

2026-10-11 22:38:45（北京时间）部署完成，公共 readiness 返回新版本且容器 healthy。镜像摘要 `sha256:778114e967d28cc0b06cdef71a6bed121f4dd6712216a3c9c5038cc4917623b8`。运行容器内复核分时价格解析仍为正确高峰价。

构建、补丁、入口与服务单元快照位于生产 `/mnt/deploy/keeco-production-20261011`。切换前停止新流量并等待在途请求/预留和运行结束，健康后恢复原入口；无需数据库迁移或历史数据改写。
