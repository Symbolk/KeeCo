# 验收数据隔离

验收数据不得写入日常使用的 KeeCo 数据库。测试租户、唯一名称、禁用资源或测试完成后恢复部分字段，都不构成数据库隔离。

历史 `p19-live-batch*.mjs` 与 `standard-mcp-live.mjs` 曾直接连接共享 API，残留账号、智能体、插件、模型及配置；现在由导入守卫在任何网络/数据库操作前拒绝执行，源码仅保留为历史断言参考。不要移除守卫后继续在共享环境运行。

可用隔离入口：

- `node scripts/acceptance/agent-studio-browser.mjs --verify --opensandbox-config /private/opensandbox.yaml`：在正常 Agent Runtime 中验证 OpenSandbox Docker 调试、文件读写、Python 命令和 IP 直连拒绝。模型为确定性合成工具调用，沙箱及服务端是真实实例；仅批准本轮合成 sandbox 工具调用，仍经过正式审批 API。私有 YAML 提供 `opensandbox` 配置，默认读取独立测试数据库，结束清理 schema、附件、cookie 与沙箱。
  添加 `--real-model deepseek/deepseek-flash` 可验证真实模型发起沙箱 Python 计算并回复结果；完整文件与网络边界仍由上述确定性场景验证。真实模型验收仅只读解析已授权共享模型，使用隔离账本，具有请求次数、token 和超时限制。

- `node scripts/acceptance/project-sandbox.mjs`：项目容器的真实文件/网络隔离、子进程、超时、取消、Git 和回收验收；仅使用临时合成文件，无数据库写入。需预先构建项目运行时镜像，并使 Docker 共享当前宿主机临时目录。运行条件与复审证据见 `docs/reviews/2026-10-09-project-workspace-fixes.md`。

- `node scripts/acceptance/agent-studio-browser.mjs`：4322 端口的 Agent 创建与统一 Session 调试验收；个人账号、本地模拟模型（最多 24 次请求）、独立 schema/附件/cookie，退出自动清理。启动时预置一条真实完成的调试会话：捕获模型发布修订 → 以客户端工厂的草稿形状创建 `StudioDebugAgent` → 调试快照 → session 提交 → 轮询至收敛，浏览器打开即有 T8 调试历史可查；预置不收敛或输入未 accepted 时脚本直接失败，不以就绪假象代替。显式添加 `--real-model deepseek/deepseek-flash` 可调用已授权的真实共享模型（可能计费）：来源目录与凭据以单连接只读事务访问，不修改日常配置和账本；只允许指定无 spend cap 模型，最多 8 次请求、每次 512 输出 tokens、45 秒超时，所有验收写入仍隔离。

- `node scripts/acceptance/projects-browser.mjs --managed`：旧组织账号直接创建项目、项目记忆和会话归属验收，隔离 schema、附件目录和 cookie；退出清理。
- `node scripts/acceptance/projects-browser.mjs`：4321 端口的个人项目验收；临时账号、项目与会话，独立 schema、附件目录与 cookie，退出清理。用于创建、编辑、归档恢复和会话归属，不调用真实模型。
- `npx tsx scripts/acceptance/market-standard-browser.ts`
- `node scripts/acceptance/published-agent-browser.mjs`
- `node scripts/acceptance/reply-feedback-browser.mjs`：4315 端口的回复反馈验收，预置已完成回复；使用输出的测试账号登录，验证评价菜单、原因多选、提交和刷新回读，结束时发送 SIGINT/SIGTERM 清理。
- `node scripts/acceptance/session-recovery-browser.mjs`（检查点恢复：已结束对话种子、独立 cookie/附件目录，退出自动清理）
- `node scripts/acceptance/file-system-browser.mjs`：4319 端口的文件系统验收，预置 SVG、HTML、Markdown、CSV 与未知格式；验证面包屑、右键菜单、新建、复制粘贴及可视化预览，退出时自动清理。
- `tests/` 中自行创建并清理独立 schema 的集成测试。
- `node node_modules/vitest/vitest.mjs run tests/model-native-api-isolated.pg.test.ts`：实际 API 组装下的个人模型、多模态请求、embedding、附件与计量验收；使用临时 schema、附件目录、cookie 和本地模拟上游，不调用真实供应商。
- `node node_modules/vitest/vitest.mjs run tests/model-catalog.test.ts`：模型目录内存/数据库契约；PostgreSQL 分支已改为随机临时 schema，不再清理测试配置中的固定 schema。

以上浏览器入口读取 `.local/test-database.yaml`，为每轮创建随机 schema，并在退出时删除。新增验收必须拥有完整生命周期：独立 schema、独立附件目录、独立 cookie 名称、关闭模拟服务、成功/失败/信号退出时清理。不能将 `config/local.yaml` 或共享 `keeco` schema 作为写入目标。

清理存量数据应先备份，再核验来源与关联关系，并通过精确记录清单执行；不能仅凭“测试”等关键词删除用户的真实内容。

## 只读目录的真实供应商诊断

`model-provider-capabilities.mjs` 是显式付费的上游兼容性诊断，不是向日常 API 写验收数据的入口。它在单连接 `BEGIN READ ONLY` 事务内读取指定共享模型及解密凭据，不修改模型、账号、品牌、配置或用量表。Key 身份、Fastify 实例和回执仅在进程内；只发送脚本生成的图片，不读取用户附件。它不替代隔离环境的完整治理验收，且拒绝带 spend cap 的供应商。

先编译当前工作区：`node node_modules/typescript/bin/tsc -b apps/api`。使用 Node 24。下列示例中的模型 ID 必须确实存在并获得授权；省略 `--execute` 仅打印帮助。

```sh
node scripts/acceptance/model-provider-capabilities.mjs --execute \
  --config config/local.yaml --tenant local \
  --models sophnet/qwen3.5-flash,sophnet/gpt-5.3-codex,sophnet/claude-sonnet-4-6 \
  --report .local/model-provider-capabilities.json

node scripts/acceptance/model-provider-capabilities.mjs --execute \
  --models sophnet/gpt-5.3-codex --only-upstream --websocket-inference \
  --report .local/model-provider-websocket.json

node scripts/acceptance/model-provider-capabilities.mjs --execute \
  --models deepseek/deepseek-flash --only-upstream --files \
  --file-reference-format deepseek-chat --report .local/model-provider-files.json
```

`--websocket-inference` 验证首轮和 `previous_response_id` 续轮；没有该开关时只检查握手与立即关闭。`--codex-wire` 另测本地 Codex 检出的 `stream:true` 消息格式，默认使用省略该字段的标准格式。只得到 101 不代表推理通过。

只有 `--files` 才上传合成 PNG，使用 1 小时过期策略，在 finally 删除本轮拿到的远端 ID。该探测是 Bearer `/files` 的 OpenAI/DeepSeek 形状；不代表所有 Files 协议通用。`--file-reference-format deepseek-chat` 使用 DeepSeek 的扁平文件引用块，其他协议不应套用。脚本不记录账户文件列表，清理失败会在权限 0600 的报告记录 `pendingCleanupFileId`，须按该精确 ID 处理。进程被强制杀死、机器断电和网络失败不能保证即时删除，供应商有效期是第二层保障。

脚本退出码 0 仅表示诊断完成，是否通过应读取每项结果；错误状态不能由退出码或模型目录标签替代。每次真实推理可能由供应商计费，不写入 KeeCo 日常账本。

## 独立 OCR 可行性诊断

```sh
node scripts/acceptance/ocr-local.mjs --execute --report .local/ocr-local.json
```

需要本机 `tesseract`，默认使用 macOS 的 Hiragino Sans GB；其他环境通过 `--font /absolute/path/to/chinese-font` 指定覆盖测试文字的字体。脚本下载官方固定版本中英文语言包并校验摘要，使用临时目录，不修改系统语言包或产品配置，结束清理。英文或中文不匹配时退出码为 1，报告保留实际结果、坐标和置信度。它验证独立进程能力与合成样例，不代表扫描件、表格或生产 OCR 已验收。

本轮真实结果与接入要求见[四项核查](../../docs/reviews/2026-10-09-model-gateway-followup-assessment.md)。
