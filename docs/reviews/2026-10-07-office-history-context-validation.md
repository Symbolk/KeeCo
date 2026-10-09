# Office 历史回执投影：P1 首版验证

日期：2026-10-07。范围：授权证据回源、可替换 Context 策略、Office 历史视图及只读离线对照。不是整个记忆系统的完成声明，也不是线上模型质量验收。

## 实现

- `agent-runtime/context-evidence.ts` 从服务端封存的 Session snapshot 提取历史调用身份、原始结果和 SHA-256 摘要，沿用现有调用/回执配对方式。模型参数不能指定授权身份。
- `SessionEvidenceReader` 验证当前 principal 与绑定、租户/工作区/Session、成员身份、历史可见下界、输出 audience、顶层工具项、原始账本内容和来源政策。批量读取只在一次组装内复用账本 reader；返回前重新读取成员与选中项，撤销或变更使读取失败。
- `session.evidence.read` 在 sealed native dispatch 内读取完整原始历史回执。默认不截断；调用者明确指定 offset/maxCharacters 时返回标明 UTF-16 单位的片段及 nextOffset。该只读工具不扩大 Session 或文档权限。
- `AgentContextStrategy` 支持注册、移除、版本记录和取消；通用 Composer 不导入 Office。策略只能替换精确匹配的服务端历史回执，不能修改用户输入或调用参数。未知策略、错误引用及重复替换明确失败。
- `office-history-v1` 只处理可识别的历史成功 `transact` / `compose` 回执；仅省略较大的 `metadata.inspect` / `metadata.text`，保留其余元数据、警告、资源名、版本、digest 和原调用参数，并加入明确回源引用。投影不减少大小时保持原样。
- Office 来源授权复用现有 Session/委派 lineage 的选区检查，并验证当前用户拥有的 Document 精确版本及 digest。首版不处理选区、提案、未知包装结构；不能验证的来源拒绝，不能以权限失败为由退回注入原文。
- API 与独立 worker 都接入回源能力和策略。默认仍为 `full`；新 Run 必须实际绑定并具有 `session.evidence.read` 定义，才可能产生投影。已有 binding 不会被补写或扩大。

## 离线样本

沿用[原始审查](./2026-10-07-session-token-cost-audit.md)的最后一次模型调用 `01a11620-74d4-74fa-bd1a-846292269c21`，所属 Session 为 `01a11244-38a8-713e-ab82-4bbf669872a0`。

采用数据库连接级只读模式，读取既有 snapshot、账本、Session 与文档版本；未重跑模型或工具写入。原文仅在内存中处理；本地忽略目录保存脚本和汇总，不保存对话正文。

| 指标                                 |                   结果 |
| ------------------------------------ | ---------------------: |
| 可解析历史证据                       |                  90 条 |
| 符合首版规则且通过现行授权核对的回执 |                  16 条 |
| 基线中立输入 UTF-8 JSON 字节         |                947,759 |
| 投影后字节，含新增回源工具定义       |                631,372 |
| 减少字节                             |   316,387（约 33.38%） |
| 原工具参数/用户正文/助手正文         |               保持不变 |
| 工具结果正文                         | 720,558 → 403,406 字节 |
| 工具定义                             |   36,133 → 36,898 字节 |

上述口径为标准化 `{transcript,instructions,tools}` 的 UTF-8 JSON 大小，不是实际 tokens、供应商协议字节、缓存命中或费用。新回源工具仅加入离线候选输入，没有修改旧 Run 的绑定。

单连接只读数据库下，一次测得初版逐条复核耗时 11,162 ms；改为一次组装内批量读取、最后复核后测得 8,454 ms。仍接近默认 10 秒组装超时，不能据此承诺生产延迟；需要在正常连接池和代表性任务集上测 P50/P95，并继续优化账本/版本批量查询。不要仅扩大超时来宣称性能问题已解决。

本地证据：`.local/token-memory-review-20261007/replay-office-history.mjs` 与 `office-history-replay.json`。主要汇总已保存在本文件，避免依赖未提交的本地原始数据。

## 验证与启用边界

最终验证：13 个定向测试文件、110 项测试通过；`npm run build:server`、`tsc -p tsconfig.tools.json --noEmit`、改动代码 ESLint 和 `git diff --check` 通过。架构边界检查通过，仍报告仓库既有的 `cordis-plugin-loader` YAML 配置基线例外，本次未增加例外。

本地运行核验：现有 `scripts/dev.ts` 管理的 API 进程工作目录为当前 KeeCo 工作区；8080 页面源码包含 Vite 客户端，`8080/health/ready` 返回 development / ready，4310 存活接口正常。没有切换到发布快照。

定向测试覆盖原文往返、完整/显式分页读取、伪造引用、跨租户/工作区/Session、principal 不一致、成员撤销、历史边界、较窄 audience、读取中权限改变、子调用、回执漂移、Document digest、选区/委派限制、策略取消和卸载，以及原有 Office 路径。

配置入口：

```yaml
runtime:
  context:
    strategy: full # 默认；受控验证时可选择 office-history-v1
    contributorTimeoutMs: 10000
```

策略生效于后续组装，已持久化的模型 intent 仍按原输入执行；回退到 `full` 不改写任何历史账本或文档。未修改本机实际运行配置，未将测试站切换到新策略。

尚需完成：真实模型任务质量/精确编辑/回源成本评测、较长任务下的延迟验收、原生 Harness 的统一 Context 接口、工作状态与结构化长期记忆。本阶段的来源授权仅承诺现有个人 Document 所有权和 Session/选区政策，不代表已经实现完整的跨应用企业派生失效系统。

## 后续增量

按引用/调用精确读取与原生参考贡献身份隔离已继续实现，19 个测试文件共 170 项通过。同环境两组只读对照的回源组装耗时从 8.32–8.96 秒降至 4.70–4.77 秒，投影内容大小不变。详见[后续验证记录](./2026-10-07-native-context-and-evidence-performance.md)。上文 8,454 ms 与 110 项测试是首版阶段记录。
