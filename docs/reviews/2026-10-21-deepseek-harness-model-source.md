# DeepSeek Harness 模型来源接入与真实验收

2026-10-21，当前工作区 macOS 桌面 personal-local。

## 使用与实现

在共享会话中用 `@dsh` 或选择 DeepSeek Harness，输入区上方提供“沿用本机配置”和“使用 KeeCo 模型”。选择后点击“应用”，作用于此账号该智能体的新任务；运行中的任务保留原绑定。不需要配置 KeeCo 默认模型，不新增配置弹窗。智能体列表仍仅展示名称、图标和安装状态。

沿用本机配置时，由 Harness 自身读取原生配置和登录，KeeCo 不复制凭据。使用 KeeCo 模型时，现有 Cordis 插件在本次运行目录生成原生 `--patch` 覆盖层，配置 `llm-pi-ai`、`acp` 和 `agent-default-model`。原有 profile、home 配置和凭据文件不写回。覆盖层只有任务回环地址、模型别名及凭据环境变量引用；供应商密钥仍由 KeeCo 既有网关持有，子进程收到的只是任务级短期回环令牌。

任务与恢复仍通过原生 ACP。Harness 使用标准 `configOptions` 模型选择项，不使用 Hermes 的旧 `models.currentModelId` 返回格式。插件检查对端确实广告了预期模型；恢复会话若保留旧选择，通过 `session/set_config_option` 设置并核验返回值，未确认则拒绝发出任务。不新增应用版本上限，不因协议失败降级到无审批执行。

两种来源均沿用 KeeCo 项目目录授权与精确内容审批。KeeCo 模型模式下 OS 网络约束只允许任务模型网关及工作区 MCP 的回环端口；每次模型请求重新校验授权，并进入原有模型治理和调用记录。原生工具不能直接写项目，文件写入通过 KeeCo 文件端口完成。关闭运行后清理任务覆盖层和短期服务。

原生接口依据：正式安装包 `@deepseek-ai/dsh` 0.2.1-rc.2 的 CLI、ACP、llm-pi-ai 文档和源码；公开说明见 [CLI 配置层](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/README.md) 与 [供应商配置](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md)。应用发行版本仅记录本轮实测环境，不作为精确版本锁定。

## 真实验收

独立 SQLite、附件目录、cookie、临时已有项目及隔离宿主；未向日常数据库创建验收实体，也未修改日常模型设置。KeeCo 模型使用用户先前授权参考的 Claude Code Sophnet 连接，仅在隔离模型目录中创建，由现有凭据存储管理。没有模拟模型、协议模型 fixture 或 KeeCo 默认协调模型。

| 来源 | 场景 | 结果 |
| --- | --- | --- |
| 沿用本机配置 | 授权已有目录，批准创建再批准修改 | 原生任务完成，文件为 `export const answer = 2;` |
| 使用 KeeCo 模型 | 同一创建、修改流程 | 原生任务完成，6 条 Anthropic Messages 网关成功记录，文件内容正确 |
| 使用 KeeCo 模型 | 拒绝首次写入 | 原生任务结束，3 条真实网关记录，文件未生成 |

批准前原文件内容保持不变；错误审批摘要被拒绝；场景结束撤销测试项目授权。10 份 Harness 原配置文件及凭据文件的 SHA-256 前后一致，报告只保留哈希和路径，不保存内容。

首次 KeeCo 模型尝试发现 `--patch` 被错误放到 Node 入口文件前；修正为 Harness 启动参数并补回归测试后，重启隔离宿主，上表真实任务全部通过。

相关 4 个测试文件共 42 项通过（最后修改后重新运行 native ACP 与 setup 的 31 项），覆盖两种模式保存及切回、两种模型线协议覆盖层、Node 参数位置、ACP 广告与模型确认、恢复选择变更、网关鉴权/撤销/取消和 OS 端口隔离。服务端构建、客户端类型检查、改动范围 lint 和 diff 空白检查通过。

隔离浏览器已验证 `@dsh` 的内联控件、Sophnet 模型名称以及切回本机模式并保存。目录选择与修改审批通过现有宿主及共享会话 API 验收，不计为 Electron 原生目录选择器人工点击验收。真实请求使用 Anthropic Messages；OpenAI Chat 有适配和回归，本轮未做该上游协议的真实调用。恢复模型选择有协议回归，本轮没有额外声称跨来源的真实历史会话续聊通过。

汇总证据：`.local/dsh-model-source/report.json`，配置保全：`.local/dsh-model-source/preservation.json`。逐场景证据位于 `.local/external-agent-setup-live/tasks-deepseek-harness-*.json`。结束关闭隔离宿主和浏览器，删除隔离数据库、附件和任务覆盖层。日常 4310 服务仍从当前工作区启动，8080 提供 Vite 最新组件与 SQLite ready API。
