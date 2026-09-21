# DSH 记忆与 Loop 插件复测（2026-09-16）

## 结果

目标仍为 `tlaic-prod / KeeCo`。

- 四个 DSH 原生包都未通过平台直接安装的包格式校验，均缺少 `plugin.json`。
- **haitang1/dsh-memory 的独立 MCP 服务在生产主机隔离容器中运行成功**：初始化、发现九个工具、
  写入、检索、跨容器重启召回、去重、删除均通过；上游 MCP 集成测试也通过。
- 这证明该插件有可复用的独立运行入口，但不等于已经接入 KeeCo 的插件市场或对话。
  本次新增平台安装数仍为零。其自动总结、会话上下文注入和 Web 设置页没有被验证。

## 活跃度筛选

按 GitHub API 的默认分支提交记录检查最近 30 天（2026-08-17 起），并核查发布与 npm 注册表。
提交数包含合并提交，不等于活跃贡献者人数；仓库关注数也不等于生产用户数。这些项目总体社区
规模仍小，以下是有近期维护证据的候选，不能据此宣称已经成熟稳定。

| 候选 | 本次固定版本 | 最近 30 天提交数 | 最新默认分支提交日期 UTC | GitHub Stars |
| --- | --- | --- | --- | --- |
| [haitang1/dsh-memory](https://github.com/haitang1/dsh-memory) | 0.2.12 | 13 | 2026-09-10 | 2 |
| [Asher-2000/dsh-memory-connect](https://github.com/Asher-2000/dsh-memory-connect) | 0.6.1 | 30 | 2026-08-27 | 7 |
| [Ephemeral-AI-Lab/dsh-plugins 的 loop](https://github.com/Ephemeral-AI-Lab/dsh-plugins/tree/main/plugins/loop) | 0.1.4 源码 | 47，整个插件仓库统计 | 2026-09-04 | 47，整个仓库 |
| [omdsh-dev/dsh-verified-ralph](https://github.com/omdsh-dev/dsh-verified-ralph) | 0.2.1 | 20 | 2026-09-05 | 0 |

Memory Connect 最近正式 Release 为 v0.6.1（2026-08-27），npm 同版本可查。
Verified Ralph 最近 Release 为 v0.2.1（2026-09-05）。haitang 的版本更新见源码和 CHANGELOG，
GitHub releases API 未返回正式 Release。

**Loop 安装渠道存在文档与注册表不一致：**

- 仓库 README 建议 `dsh-loop@0.1.4`，但实际访问
  [npm 0.1.4 元数据](https://registry.npmjs.org/dsh-loop/0.1.4) 返回 HTTP 404。
- [npm 包元数据](https://registry.npmjs.org/dsh-loop) 没有 versions 或 dist-tags，
  记录 2026-08-20 撤下 0.1.0 至 0.1.3。
- 这不表示 Git 源码不可用。本次按完整提交固定 `plugins/loop` 子目录进行检查。

## 固定源码

| 候选 | Git 提交 |
| --- | --- |
| haitang memory | `f8219666f4e77903f233af61f9f5a03b75601662` |
| memory-connect | `d3df500883597ecc26db61eeee246fc30a9165ae` |
| loop 仓库 | `d7a605ff4fc307d0345499e81956c831fac013a8` |
| verified-ralph | `4bd126d331945d42c56c13ab0076b76017db1239` |

## 逐项判断与接入方式

### 1. haitang1/dsh-memory：独立服务可运行，平台接入待桥接

`bin/dsh-memory-mcp.mjs` 仅依赖 Node 标准库和自己的 `lib/store.js`，无需 DSH Context，
无需模型 API Key；原文件未改动。它通过 stdio JSON-RPC 提供九个记忆工具。

生产实测分三次独立容器执行，共享本次 KeeCo 验证专用目录：

1. 初始化、发现九个工具、`memory_add` 写入合成事实，`memory_search` 找到同一条记录。
2. 删除第一个容器并新建容器，再次找到相同 ID 与内容；重复添加返回 `duplicate: true`。
3. 第三个容器删除该合成记录，搜索结果变为空。

另执行上游 `test/mcp.integration.test.js`，1 项测试通过。记录 ID 为 `mem-748149a3`。
全部测试禁网、没有模型凭据和模型调用，测试内容不含企业数据。

版本细节：package.json 为 0.2.12，但 MCP initialize 自报 0.2.0，协议版本为 2024-11-05。
本次以源码提交为版本依据；后续桥接需要做协议协商验证，不能只相信 serverInfo 版本字段。

本平台活跃 MCP 调用路径使用 `StreamableClientTransport`。可行的下一步是：

```text
KeeCo 工具调用
  → 带鉴权的 MCP Streamable HTTP 桥接
  → 本租户专用 Node 进程
  → 原版 dsh-memory stdio MCP
  → 本租户专用持久存储
```

还需生成平台 manifest、descriptor/schema 和操作权限，经过发布准入、安装与激活。
第三方的 global/workspace/project scope 不是本平台租户权限模型；不能让多个租户共享
同一个 global 存储。建议先开放 add/search/read，删除、合并等操作另行配置权限。

当前独立入口支持工具式记忆；DSH 原生的自动提炼、自动注入、设置页不随 MCP 入口一起获得。
没有修改 Go 内核，没有把 stdio 当成 Go 插件 ABI。

### 2. Asher memory-connect：不能直接运行于当前平台

源码是 Cordis Service，依赖 sessions、systemPrompt 和 session/event 等宿主事件；使用
`node:sqlite` 持久化，整理逻辑可消费宿主 LLM。可选语义召回需额外 embedding 服务，默认关闭。
它所调用的 embedding HTTP endpoint 是外部依赖，并不是它自己对外提供的记忆服务接口。

原包没有本平台清单，也没有发现可直接使用的独立 MCP/HTTP 服务入口。本次未执行该插件。
适配需要隔离数据库、映射会话事件和记忆注入，并决定后台提炼与 embedding 的资源预算。

### 3. dsh-loop：定时重复提示，宿主依赖阻断

它不是替代整个 Agent 执行循环的驱动。它创建会话级定时提示，通过会话 inbox 唤醒 Agent。
源码注入 tools、commands、agents、sessions、sessionPersistence、sessionProjections，
监听 agent/created，并注册 loop/change 事件和 Web 扩展。

原包无平台清单；宿主会话对象和唤醒入口与本平台不兼容；npm 指定版本还存在上面的分发问题。
本次未创建任何循环任务或后台唤醒。

适配需要连接本平台的持久化调度、消息投递和租户授权，并验证重启恢复、取消、重复投递、
并发上限与总调用费用。单独加一层 HTTP 转发不能完成这些生命周期语义。

### 4. verified-ralph：多轮子代理与验证器循环，宿主依赖阻断

依赖 tools、subagents、systemPrompt、verifier，并固定引用另一个 verifier 插件源码。
每轮创建子代理、读取会话轨迹并评分；当前 Go Harness 没有这些 DSH 对象的兼容实现。
本次未触发子代理或真实模型调用。

该版本已包含预算配置，但默认值较大：最多 256 轮、512 次 verifier 调用、8,388,608
verifier tokens、每个 child 32,768 tokens、总时长 1 小时。这些是配置上限，非实际消耗。
接入应通过本平台编排合同适配生命周期、取消、用量归属与预算，而不能把原模块直接动态加载。

## 验证环境与证据

- API 使用上一轮相同镜像和提交 `09b711c4bd7623416500839d1a05ff559062210b`。
- 原包准入使用同提交的 `tlaic-plugin validate`，四项退出码均为 1，原因均为缺少 plugin.json。
- 运行测试使用生产主机已缓存的 `node:24-bookworm-slim`，按镜像 ID 固定执行。
- 每个容器限制 0.5 CPU、128 MiB 内存、32 PID、16 MiB 临时盘，非 root、禁网、只读根文件系统、
  移除 capabilities，不挂载 Docker socket、平台配置或业务目录。每次测试最多 45 秒。
- 没有安装 npm 依赖或执行第三方安装脚本；所有测试容器执行后删除，没有留下常驻定时器。
- 专用证据目录：`tlaic-prod:/mnt/deploy/plugin-evaluations/20260916-memory-loop-GlyQgD/`。
  `admission-results.tsv`、`*.admission.log`、`memory-{write,recall,cleanup}.log`、
  `memory-upstream-test.log` 和 `environment.txt` 保存实际结果。
- 本地原始仓库与活跃度快照：`/tmp/tlaic-dsh-memory-loop-GlyQgD/`。

建议后续优先接入 **haitang memory 的 MCP 工具入口**。若目标是循环执行，应先明确是定时唤醒
还是多轮子代理迭代，再分别选择 Loop 或 Verified Ralph 的适配边界。
