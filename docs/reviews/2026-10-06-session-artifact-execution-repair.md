# 会话执行与产物版本联调修复（2026-10-06）

目标会话：`01a10cbb-f0e9-73af-8dd5-c43e08120952`。这是对当天早期故障诊断的补充，包含 17:14 开始的第三轮。以下时间均为北京时间。

## 已核实的执行事实

| 用户输入 | 运行时间 | 结果 | 文档写入 |
| --- | --- | --- | --- |
| 最初研究请求 | 10 月 5 日 23:43:27–23:46:49 | failed | 无 |
| 继续吧 | 10 月 6 日 16:41:14–16:42:39 | failed | create → v1，仅标题 |
| 继续 | 10 月 6 日 17:14:21–17:19:12 | failed | 5 次 transact，v1 → v2 → v3 → v4 → v5 → v6 |

三个输入分别有确切的 `claim.claimedByRun`，运行区间不重叠。最近一轮所有 call 均只有一次 attempt，五次文档写入使用连续的 baseVersion，没有写入区间重叠或同版本并发覆盖证据。首轮有并行检索，不能把正常并行读取泛化为并行写入。

三个运行最终均遇到旧版 `provider_invalid_response: model provider response carried no message`。文档 v6 有正文及表格（3940 字符、85 段、1 表），但开放问题、总结及完整性校验未完成。“文档已创建/已编辑”只表示那次工具调用成功，不表示研究任务完成。没有续跑、补写或篡改原会话的失败记录。

## 缺陷和修复

1. **产物没有稳定归属到实际生成轮次。** 历史记录缺少 answeringInputSeq，镜像又会覆盖 sourceRef；sourceInputSeq 是可见性下界，不能用作回答轮次。现在从可见的成功 Office 修改回执匹配 documentId、version、digest，再结合输入 claim 定位轮次。失败、只读、导出、无变化及摘要不匹配的回执不会冒充生成来源。延迟的镜像归入原轮，版本比较不会因迟到的旧版本回退。
2. **同一版本的通知反复打断执行过程。** 只有当可见的精确版本产物已存在，才折叠其重复 delivery/supersedes 通知；校验失效通知仍保留。原始账本不删除。
3. **历史产物被最新版本替换，且点击时再次丢失版本。** 去掉时间线全局 latest 替换；卡片把 versionRef 一直传到面板，预览、下载、继续修改引用均使用该版本。指定版本缺失时明确报错，不降级到最新文件。总产物入口仍展示每份文件最新版本。
4. **历史 Office 产物打开实时编辑器会显示当前内容。** 对历史 Office 版本明确提供固定版本下载，不把当前编辑器作为历史版本预览；历史 PDF 走固定字节预览。当前版本仍使用文档区。此次没有新增历史 Office 在线编辑器。
5. **后台版本修复生成全对全 supersedes 关系。** 文档修订修复查询现在只推进相邻版本，避免每个旧版本关联所有未来版本。content.relation 使用独立事件 itemId，不再覆盖原 resource.linked 的内容并沿用其旧时间戳。真实 PG 回归覆盖多 audience、幂等修复、相邻关系及原链接保留。
6. **运行结束后孤立工具草稿可能仍显示进行中。** 即使模型 anchor 尚未到达，终态 run.settled 也能停止相应工具预览。
7. **模型调用投影重复复制累计上下文。** 此会话 119 个 item 的 payload 合计 5,267,736 字节，197 个 event 的 payload 合计 9,802,919 字节。新产生的 legacy/native model call 投影改为 ledger 引用及 usage，不复制完整模型输入/输出；正文仍由模型回执 hydration 恢复，工具参数和回执不裁剪。账本原始请求、结果保持完整。此改动不回写已有历史大 payload。

## 验证与证据

- 使用用户授权账号真实登录，并通过 SSH 本地转发连接同一远端 API，在本地修复版 Vite 页面读取原会话。原 100.88.137.67:8080 本机直连不可达，本地旧 API 的大 item 读取另有 PG 57014/网络超时；远端直连读取成功。这次没有以网络失败推断并发写入。
- 对真实 119 个 timeline item 回放：修改前 10 个回复分组、6 个散落产物版本、11 个独立文件通知；修改后 3 轮、2 张本轮产物卡（v1/v6）、0 个重复文件通知，三轮均非运行中。
- 浏览器实际点击验证：第二轮 v1 文件描述为 4.3 KB 并标为历史产物，第三轮 v6 为 23 KB；刷新后仍是三个回复、一个文档、两轮各自的产物。浏览器下载事件等待超时，没有将该操作声称为下载成功；固定版本下载及引用行为由组件回归测试验证。
- 客户端 5 文件 120 项通过：timelinePresentation、SessionTimeline、sessionReducer、callPresentation、ArtifactPane。
- 后端 6 文件 33 项通过：unified-session-scheduler、session-model-messages、session-model-messages.pg、session-resources.pg、session-resource-mirror-failure、collaboration-resource-projection.pg。新增模型投影案例覆盖完整账本保留、消息继续投影与投影大小小于 1500 字节。最后的类型修正后 scheduler 17 项单独复验通过。
- PostgreSQL 测试使用独立临时 schema 并清理；没有运行会 TRUNCATE 共享 schema 的并发测试。
- 服务端构建、客户端生产构建、客户端与 tools TypeScript 检查、修改代码的 ESLint / Prettier 与 diff whitespace 检查通过。客户端构建仍有已有 vendor eval / 大 chunk 提示，未修改打包策略。未将定向回归表述为整个共享工作区的全量验收。
- 原始只读快照、逐文件修改前快照、回放输出、构建及检查日志、真实浏览器截图保存在忽略目录 `.local/session-concurrency-repair-20261006/`，不将用户会话原文、账号凭据或数据库配置提交。

## 交付边界

这是工作区源码修复及本地修复版前端连接真实旧 API 的验收。运行服务仍使用 `e643257-shared-data-20261006` 发布物，未部署、重启服务或迁移共享数据库。后台修改已经通过隔离测试，但未声称已在原 URL 生效。

模型空回复的分类与有限重试已有其他未发布改动，见 `2026-10-06-agent-os-session-failure-diagnosis.md`；本次没有把修复产物投影表述为已解决供应商空回复，也没有把未完成报告标记为完成。工作区有大量既有未提交改动，本次未重置或一并提交它们。
