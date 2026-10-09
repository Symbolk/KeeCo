# 跨 Run 资源恢复与本地浏览器联调

本轮将封存的 Session Office 回执接入资源工作集，使新 Run 能恢复已观察的文档，并区分历史观察版本和当前提交版本。Context 负责组装，Session 与 Document 保持来源和授权的最终权威。

## 实现

- 当前 Run 的资源优先，历史资源只填充共享的 8 项预算；同一文档只复核最新历史观察。最新来源被拒绝时不退回旧回执，也不将拒绝解释为空结果。
- 历史引用经 Session audience、历史可见起点、封存回执、当前 Office 授权及精确版本复核；读取结束与最终采用继续检查身份、来源和当前版本。历史回执没有可靠时间时使用 null，并保留来源 Run、reference、digest。
- 修复原生账本的 `result.value` 包装识别；投影保留包装中的其他字段。create 回执允许由结果给出新文档 ID，其他操作仍要求参数与结果的文档 ID 相同。
- API 与 worker 使用同一组合资源来源。贡献版本升级为 2。
- `run.failed` 持久记录上下文阶段的有界原因码，避免只留下通用失败文案；任意异常正文不会写入这个诊断字段。

## 运行切换

用户明确授权后，已停止 tlaic-dev 的 `keeco-test-api-1`，将共享 keeco schema 从 0203 迁移至 0214，并由现有 `scripts/dev.ts` 运行当前工作区。此前审查文档中的“未迁移共享库、未切换运行服务”是当时状态，本记录更新运行事实。

确认 API 4310 的进程工作目录为当前 KeeCo 工作区；8080 页面返回 Vite 客户端，`/health/live` 返回 alive。未使用发布快照或其他检出目录。远程测试 API 仍停止，当前工作区占用执行所有权。

在已登录的本地 Chrome 中完成只读联调。最初两次请求在模型派发前失败；第二次持久诊断确认 `context_timeout`。将本地 `runtime.context.contributorTimeoutMs` 从默认 10000 调整为 30000 后通过，保留全部授权与来源复核。该配置是联调缓解措施，不能代替延迟优化。另观察到远程数据库连接偶发超时。

## 浏览器与账本结果

- Session：`01a111e7-2a80-7788-b554-d8a6b8a58104`。
- 成功 Run：`01a118fd-5705-736c-a537-8d672e891888`，最终状态 succeeded。
- 实际工具仅为 `session.office inspect` 与 `agent.finish`；读取 Agent Memory 简介综述.pptx，版本 7，共 3 页。
- Document 当前版本仍为 7，digest 为 `c722738608cdae85a7e0f5f63055694409c61b4cfe2dd0041181129e15fe63c1`；未新增文档版本。
- 首轮实际采用 `keeco.office-working-resources` v2，1300 字符；后续采用当前 Run 观察，资源贡献 1124 字符，并加入工作状态。
- 浏览器最终显示成功回答和 129184 总 tokens。账本报告三轮输入分别 40628、44000、44162，合计 128790；输出合计 394。
- 本地证据：`.local/context-browser-debug/readonly-result.json`、`readonly-success.jpg`。

模型第二轮先输出普通答案，第三轮才按执行协议调用 agent.finish，造成额外一次大上下文请求。这是明确的收尾轮次优化点；不能通过跳过完成协议或权限复核来掩盖问题。

## 验证与边界

12 个相关测试文件、113 项通过，含隔离 PostgreSQL 的两种账本、跨 Run 恢复、历史可见起点撤销、回执变更、当前版本批读、采用复核和持久诊断。服务端构建、tools TypeScript、定向 lint、格式与 diff 检查通过。全局架构边界检查仍报告本轮未修改的 `packages/websearch/src/proxy-policy.ts` 读取环境变量问题，未将其计作通过。

本次是跨 Run 资源恢复及真实链路验收，不是 Token 节省对照实验。默认历史策略仍为 full。历史封存材料和所选完整回执仍在后端读取与校验，多次最终复核具有 I/O 成本；更多领域资源、完整历史撤销、生产 tokenizer、成本与质量对照仍未完成。
