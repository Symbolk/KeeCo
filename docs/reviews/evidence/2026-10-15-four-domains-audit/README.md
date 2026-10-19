# 四域审计证据

对应报告：[`2026-10-15-four-domains-implementation-audit.md`](../../2026-10-15-four-domains-implementation-audit.md)。

- `manifest.json`：HEAD、分支、关键源码摘要、构建与进程工作目录。
- `runtime-snapshot.json`：最终 HTTP/数据库只读检查、三个探针 schema 的清理确认。
- `tests-summary.json`：28 个测试文件、461 项断言的名称与状态；459 通过、2 项 Creator 标题断言失败。
- `dlp-boundary-result.json`：相同模型与 DLP 规则下，HTTP 网关拒绝、Session 内部模型仍收到合成标记。
- `genui-original-result.json`：原脚本当次工具发现假设不匹配导致超时。
- `genui-adapted-result.json`：审计副本适配按需工具发现后，七个 Run 收敛及审批/续跑证据。
- `dlp-boundary.mjs`、`genui-adapted.mjs`：可复现审计脚本。相对于当次执行副本，仅修正存档路径、创建报告目录、关闭交互浏览器模式、移除临时登录信息输出，并加入 TEST/日常数据库目标不同的前置检查。

所有探针使用独立 `.local/test-database.yaml` 数据库中的随机 schema、独立附件目录、cookie、临时主密钥和本机模型服务，在 finally 清理。请求使用实际 Fastify 应用装配的 `app.inject`；不是 nginx/浏览器验收，不调用真实外部模型。

从仓库根目录复现（需已有依赖、可用独立 TEST 数据库与 Node）：

```sh
npm run build:server
node docs/reviews/evidence/2026-10-15-four-domains-audit/dlp-boundary.mjs
node docs/reviews/evidence/2026-10-15-four-domains-audit/genui-adapted.mjs
```

新结果写入 `.local/four-domains-audit/`，不会覆盖本目录历史证据。DLP 探针用于观察覆盖差异；应查看结果的 `checks.dlpBoundaryGapReproduced`，不能仅凭退出码判断问题仍存在。产品修复后应另写“所有路径拒绝且正常样本成功”的回归验收，不把漏洞复现作为正常验收目标。

测试原始输出保留在 `.local/four-domains-audit/`。本目录只保存审计所需摘要与合成数据，不包含数据库连接串、真实密钥或用户业务内容。
