# 验收数据隔离

- `node scripts/acceptance/model-pricing.mjs`：先构建 API，在独立 TEST 临时 schema、附件目录和 cookie 中核验个人与共享模型的管理、用户、文档接口价格一致，确认读取不改变原始十进制定价。`--browser` 在 4326 保留环境，4327 为本轮浏览器设置测试 cookie；前端使用工作区 5173，文档需先构建。结束发送 SIGINT/SIGTERM 清理，不调用真实供应商。

- `node scripts/acceptance/gateway-body-limit.mjs`：先构建 API，在独立 TEST 临时 schema、附件目录和 cookie 中验证约 80 MB 的 Bearer/个人网关请求到达本地模拟上游，显式 1 MiB 策略仍拒绝、0 回退到 128 MiB、超过 128 MiB 被拒绝；结束清理，结果写入 `.local/image-validation.json`。不调用真实供应商。镜像验收设置 `GATEWAY_ACCEPTANCE_PROXY` 指向同一隔离网络的 Caddy，可验证代理及实际 HTTP 链路；此模式 API 在容器内监听 4310。

- `node scripts/acceptance/documentation.mjs`：在独立测试 PostgreSQL 中创建临时数据库、个人账号、附件目录和 cookie，遍历文档页面与引用资源，校验匿名/无效/退出会话及缺失路径；成功和失败均清理。先构建 API 和 `npm run build:docs`。加 `--browser` 在 4326 提供真实隔离 API，4325 仅为本轮测试浏览器设置临时 cookie；SIGINT/SIGTERM 后清理。加 `--bridge` 将同一套验收通过独立文档服务执行，验证向主 API 实时转发会话校验的部署方式。

- `node scripts/acceptance/unified-plugin-catalog.mjs`：独立测试 PostgreSQL 临时数据库、附件和 cookie；验证商店与会话目录一致，以及 Office＋foundation＋monitor(capacity=17) 在默认会话、调试 Agent、已发布 Agent 中通过真实 Cordis Loader 装配并持久化 DOCX；断言缺少依赖和错误配置被拒绝。模型为本地确定性协议模拟，结束清理。先编译当前 API。`--browser` 在 4328 留存隔离环境，4329 为本轮浏览器设置临时 cookie；需从当前工作区 `src/client` 启动独立 Vite（`npx vite --host 127.0.0.1 --port 5189 --strictPort`），退出 SIGINT/SIGTERM 清理。不得将浏览器验收指向日常共享库。

Agent 网页研究与 HTML 交付：`node scripts/acceptance/conversational-creators.mjs --research --real-model sophnet/GLM-5.2`。真实模型逐轮创建项目、Agent、四个研究 Skill、HTML Skill；正式发布后执行网页读取、HTML 保存/打开、反馈修订、记忆写入与新会话验证、临时简讯、定时任务及一次性到点验证。仅在独立 TEST 临时 schema、附件目录、cookie 中写入，来源是脚本中明确列出的五个具体页面；不把模型知识当成已读取资料。共享模型目录只读，调用可能计费，每个进程最多 180 次请求，每次最多 8192 输出 tokens / 180 秒。

添加 `--research-browser` 在 4323 保留浏览器验收环境。失败时关闭服务并将隔离环境的恢复信息保存在权限为 0600 的 `.local/research-isolated-checkpoint.json`；修复代码、重新编译后用同一命令加 `--research-resume` 恢复，不在共享库重建实体。成功后浏览器验收完成发送 SIGINT/SIGTERM，清理 schema、附件、恢复文件与服务。恢复文件只含合成测试环境凭据，不得加入发布包。报告 `.local/agent-research-acceptance.json` 仅在所有断言完成后标记 passed；失败和模型实际输出会保留用于复审。

对话定时任务：编译当前工作区后运行 `node scripts/acceptance/conversational-creators.mjs --schedules`。在独立 TEST 临时 schema、附件目录、cookie 中，经真实 Agent/Skill Creator 发布图式 Agent，再通过 Automation Creator Cordis 工具收集目录、提交配置、模拟用户批准确切的创建调用；断言批准前没有任务、批准后持久化及真实到点执行结果。模型是明确标注的确定性协议替身，不评价研究质量。结果 `.local/conversational-schedules-acceptance.json`，结束自动清理。`--schedule-browser` 在完成上述验证后保留 4323 环境供浏览器核验，退出 SIGINT/SIGTERM 清理；这一模式不执行无关的组织资源场景。

验收数据不得写入日常使用的 KeeCo 数据库。测试租户、唯一名称、禁用资源或测试完成后恢复部分字段，都不构成数据库隔离。

历史 `p19-live-batch*.mjs` 与 `standard-mcp-live.mjs` 曾直接连接共享 API，残留账号、智能体、插件、模型及配置；现在由导入守卫在任何网络/数据库操作前拒绝执行，源码仅保留为历史断言参考。不要移除守卫后继续在共享环境运行。

可用隔离入口：

- `node scripts/acceptance/conversational-creators.mjs --creator-auto-optimize --personal-only --question-continuation --session-auto-compaction`：验证会话跨轮自动摘要的生成、持久化和后续消费，核对原始输入不变，再走创建、自动修复、发布与同会话使用。使用确定性模型协议替身及独立 TEST 数据库、临时 schema、附件和 cookie，结束清理；不评价真实模型摘要质量。报告中的 `automaticContext.verified` 必须为 `true`。

- `node scripts/acceptance/document-operations.mjs`：用实际 HTTP API、会话工具调度和确定性模型协议替身，验证中文 DOCX 创建/修改、缺少 documentId、111 条命令、提案确认、旧选区拒绝、重新选择后的继续编辑。需要已编译的服务、发布清单，以及 `.local/test-database.yaml` 指向名称匹配 `keeco_document_test_*` 的独立数据库；每次另建临时 schema、附件目录和 cookie。仅通过正常审批接口确认精确匹配的合成调用，不绕过产品授权。报告 `.local/document-operations-acceptance.json`（可用 `DOCUMENT_REPORT` 指定路径），结束清理 schema、附件和模拟服务；不调用真实供应商，不评价模型生成质量。

- `node scripts/acceptance/personal-companion.mjs`：交心与当前记忆的四轮完整链路（读取、保存、覆盖、遗忘、继续），使用确定性模型协议模拟器和实际 API/工具/数据库；不会调用真实供应商。默认结束清理。`--browser` 在 4324 保留独立浏览器环境，完成后发送 SIGINT/SIGTERM 清理 schema、附件、cookie 对应数据和模拟服务。

- `node scripts/acceptance/personal-companion.mjs --real-model sophnet/GLM-5.2`：真实模型九轮交心验收，包含首次问候、长期偏好、临时要求、不记住、闲聊、更正、次日问候、回忆和删除。只读解析日常目录中已授权且无供应商预算上限的共享模型，实际调用可能产生费用；业务数据全部使用独立 TEST schema、附件和 cookie。最多 36 次供应商请求，每次 2048 输出 token、90 秒超时，供应商失败停止验收；不注入模型回复或工具选择。只自动批准合成测试用户的 memory.write，不绕过产品审批。次日通过回拨隔离数据时间验证，模型现场生成回复。结果在 `.local/personal-companion-real-model.json`，`passed` 仅代表列出的数据断言，自然度必须人工阅读原话。
- 加 `--continuation` 单独验收真实模型推荐新会话、检索并推荐已有会话，以及前后两次问候；结果 `.local/personal-companion-continuation-real.json`。工具只返回草稿链接，测试核对未擅自向目标会话发言。已有会话仅检索当前授权可编辑会话标题，不读取历史正文；共享目标不携带摘要。

- `node scripts/acceptance/conversational-creators.mjs`：两个会话命令的完整个人库闭环；独立 Skill 创建，以及 Agent 自动创建缺失 Skill，候选执行、真人确认发布、原会话使用已发布版本。使用确定性模型协议模拟器（最多 60 次调用），实际模型网关、GraphDriver、领域发布及数据库；不能视为真实供应商生成质量验收。默认完成后自动清理独立 schema/附件/cookie/模拟服务。`--browser` 在 4323 端口保留一个待确认的 Agent 与 Skill 组合供浏览器验收，结束发送 SIGINT/SIGTERM 清理；此模式报告标注 `preparedForBrowser`，不宣称发布验证完成。
  `--collaboration` 覆盖任务需求记录、Skill 保留草稿、Agent 继续优化、重复选择幂等、旧确认失效、真人重新准备确认以及同一实体发布；23 次确定性请求，报告 `.local/conversational-authoring-collaboration.json`。可与 `--browser` 组合查看带需求摘要的评审卡。
  `--split-publication` 额外覆盖仅发布配套 Skill、重复确认幂等、原会话使用该 Skill、再确认发布保留的 Agent，验证最终复用同一 Skill 修订。确定性模式还在原会话发送修改要求，实际调用 revise → test → prepare，核对 Agent 身份不变、技能不重发、正式修订包含修改后的指令；结果保存至 `.local/conversational-creators-split-publication.json`。
  `--cancel-during-test` 单独运行取消验收：暂停确定性上游的一次候选评测，通过真实会话 API 发送“取消”，验证上游连接中止、后续 Agent 测试不启动、两份草稿保留且没有发布；报告为 `.local/conversational-creators-cancellation.json`。不能与真实模型、浏览器保留或分步发布模式组合。
  `--pause-during-test --personal-only` 通过会话停止 API 验证父运行取消、上游连接中止、Creator 显示 `test_interrupted`、两份草稿保留且没有发布；报告为 `.local/conversational-creators-pause.json`。自动优化验收还覆盖模型容量经实际 API 显式清空为 null、恢复及 PostgreSQL 持久化。
  加上 `--resume-after-cancel` 继续覆盖真人恢复、原草稿 ID、取消/恢复来源审计、重新测试、全新确认、发布及同会话使用。默认确定性自动清理模式还去除创建者目录角色，验证其他账号不能发现、读取或确认其资源；完成发布后加入/退出独立测试团队，验证团队上下文也能使用四个会话指令、个人上下文不能读取团队技能、退出后团队权限失效但个人资源仍可运行。所有数据仍仅位于临时 TEST schema。
  添加 `--real-model deepseek/deepseek-flash` 使用已授权共享模型进行实际生成与执行，可能产生供应商费用。来源目录为单连接只读事务；仅支持无 spend cap 的共享模型，最多 36 次调用、每次 2048 输出 tokens、60 秒超时，输入只包含合成销售数据。检查后续运行 `succeeded`、预期输出和正式修订绑定，不只检查会话是否结束。此模式不能与 `--browser` 合用，结束自动清理。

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

- `node scripts/acceptance/conversational-creators.mjs --optimizers`：在同一独立测试生命周期内先创建 Skill/Agent，再验收 `/skill-optimize`、`/agent-optimize`、预算、最终验证、真人采用、原资源新修订及原会话使用。使用确定性模型协议替身与显式测试计数器（不作为生产计数能力），最多 160 次调用；当前完整场景 93 次。不能与真实模型、取消/分步 Creator 模式混用。结果 `.local/conversational-optimizers-acceptance.json`。
- `--optimizer-browser`：同样隔离，在 4323 留下待采用的 Agent 优化卡片供 UI 验收；报告不声称自动采用已经完成，结束 SIGINT/SIGTERM 会清理 schema、附件、cookie 所属测试环境及模拟服务。

- `node scripts/acceptance/conversational-creators.mjs --creator-auto-optimize`：独立 TEST 临时 schema 内验收创建测试失败自动触发优化插件、原实体修复、技能依赖刷新、复测、真人确认发布与原会话试用。使用显式测试计数器和确定性模型替身，共 30 次调用；结束自动清理，不可与其他 Creator 模式混用。报告 `.local/conversational-creators-auto-optimization.json`。
  `--personal-only` 可用于只验收个人创建闭环和跨账号隔离，不运行额外的团队资源场景；报告中 `teamBoundaryRequested: false` 明确记录此范围，不代表团队能力通过。
  `--question-continuation` 在确定性模式下追加真实提问、回答及自动续行，核验原账号认证信息、模型版本绑定和两次运行的成功终态，可与 `--creator-auto-optimize --personal-only` 组合。报告中的 `questionContinuation` 单独记录结果，仍使用临时 TEST schema 并自动清理。

- `--organization` 可与 `--creator-auto-optimize` 或 `--optimizers` 组合，在隔离数据库内将创建者空间设为组织类型，验证四个指令的闭环不依赖空间类型。组织目录读取保留原目录角色；`tests/session-authoring-access-isolated.pg.test.ts` 独立验证无目录角色的组织成员仍可使用全部指令，以及停用账号身份、退出成员关系和停用空间的拒绝。

- `node scripts/acceptance/creator-repair-real-model.mjs --execute --tenant <tenant> --user <user> --model <model>`：显式付费的真实 Creator 故障修复诊断。只读解析已授权共享模型，草稿和回执只在内存，不写共享库、不发布。使用真实 CreatorService、优化插件、GraphDriver 和模型执行与评价；最多 12 次调用，联合容量预留总预算 1.1M，每次请求输出 8,192、65 秒超时。仅支持无 spend cap 的源供应商。验证修复、复测、实体身份保持与待确认状态；配套 Skill 修复后若 Agent 已通过，不要求再次修复。不能替代独立 TEST schema 正式发布验收或隐藏集增益证据。

- `node scripts/acceptance/personal-companion.mjs --memory-following`：在独立 TEST schema 中直接检查模拟供应商收到的当前记忆引用。覆盖交心与普通会话共用全局/个人 Markdown、运行中更新后下一轮刷新、停用和清空后恢复，共 2 个会话、8 个已验证模型轮次。测试结束清理，结果 `.local/memory-following-acceptance.json`。

- `node scripts/acceptance/personal-companion.mjs --ordinary-memory`：普通会话写入闭环，独立 TEST schema、附件和 cookie。通过真实工具调度及模拟供应商请求验证首次自动写入、跨普通会话更正、临时要求不写入、交心共享读取、当前项目写入、部分遗忘、整层遗忘和继续会话；页面接口回读同一 Markdown。确定性协议替身不评估真实模型识别偏好的概率；测试模拟批准五次确切的 memory.write，不绕过产品审批，结束清理。

- `node scripts/acceptance/personal-companion.mjs --personalized-browser`：4324 端口的交心回访问候与推荐卡片验收；独立 TEST schema、附件目录和 cookie，预置三天前的交心输入和真实 Highlight。检查有聊天内容时仍问候、当天重复进入、桌面及新会话卡片只填入草稿；SIGINT/SIGTERM 清理，不调用真实模型。

- `node scripts/acceptance/highlights-browser.mjs`：构建服务端后，在 4325 启动 Highlights 浏览器验收环境，代理工作区的 5173。仅使用 `.local/test-database.yaml` 的临时 schema、临时附件和专用 cookie；打印临时账号与会话/项目/个人入口。使用确定性分析器，SIGINT/SIGTERM 清理。
- `node scripts/acceptance/highlights-browser.mjs --real-model deepseek/deepseek-flash`：在相同隔离环境中使用正式 Highlights 分析器和真实模型。只读解析日常模型目录中的已授权、无供应商额度上限的共享模型，最多 4 次调用、每次 4096 输出 token、60 秒超时，可能产生供应商费用；不写日常数据或用量账本。断言决策、观点及持久任务完成，结果存于 `.local/highlights-real-model.json`，自动清理。该合成样例验证调用链，不代表发现质量评估集。

交心目的性开场与 GenUI 闭环：

```sh
node scripts/acceptance/personal-companion.mjs --real-model sophnet/GLM-5.2 --discovery
```

此模式用真实模型生成首次与隔天问候，通过 surface action 提交回答，并检查现有 Markdown 写入、闲聊/跳过不写入和同日去重。测试仅操作独立临时 schema。样式验收可用 `--discovery-browser` 回放该次报告的问题与选项；此浏览器模式不属于真实模型验证，退出时同样清理隔离数据。

交心工作场景多轮与跨会话闭环：

```sh
node scripts/acceptance/personal-companion.mjs --real-model sophnet/GLM-5.2 --work
```

真实模型生成工作选项，经 surface action 选择后继续谈具体事项、卡点与时间约束，再实际生成新建/已有会话推荐，将返回的摘要提交到普通会话继续执行。另开无摘要会话验证模型实际选择保存的长期背景被最新 Markdown 注入并用于建议。临时任务细节通过会话摘要传递，不要求全部写入个人记忆。检查推荐不会自动发消息、不会连续生成问卷。最多 60 次供应商调用，每次 8192 输出 token、240 秒上限；更高输出预算供推理与编码后的会话链接使用。供应商失败即停止，不伪造成功。报告为 `.local/personal-companion-work-real.json`，所有业务写入在独立临时 schema，结束清理。

若已经完成已有会话推荐但后续因传输中断，可追加 `--resume-work` 分段复测最后两步：从上述真实报告读取原始工具摘要和模型写出的 Markdown，在新隔离环境通过正常记忆 API 恢复该合成样本，再真实生成普通会话续接与无摘要新会话回复。结果单独保存为 `.local/personal-companion-work-resume-real.json`，不将分段复测冒充为单次不中断的全程成功。下游主动取消连接不判作代理全局失败，仍由运行终态与预算判定。

### GenUI 共享控件样式

`node scripts/acceptance/genui-controls-browser.mjs` 在专用测试库临时 schema 中创建通用 A2UI（普通/主要/文字按钮、多选、标签、嵌套卡片、弹窗）、传统表单及问答/审批样例。使用脚本打印的地址与临时账号，分别验收电脑、390px 与 320px 手机布局，检查选中、禁用、焦点与长文案换行。原生媒体播放器保留浏览器控件。此脚本不配置真实模型，动作执行依赖对应服务，不用于验证模型或业务执行结果；浏览器只操作本地选项、切换、弹窗和草稿。SIGINT/SIGTERM 结束时清理 schema 与附件目录。

### 共享表单控件与确认弹窗

`node scripts/acceptance/ui-controls-browser.mjs` 在 4327 提供纯前端控件验收页，引用当前工作区 5173 的组件和样式。使用独立测试库临时 schema、独立附件目录和 cookie，拒绝业务 API 和所有非 GET 请求。覆盖普通/密码/多行输入、禁用与校验状态、Ant Select、统一搜索、文字按钮和删除/退出确认；支持明暗主题及 320px 窄屏。页面只更新内存中的操作计数，不执行真实删除或退出。SIGINT/SIGTERM 清理临时 schema、目录及 Vite 入口。该入口不替代业务流程验收。

- `node scripts/acceptance/login-devices-browser.mjs`：在 4326 代理当前工作区 Vite，提供登录设备管理验收账号及不同客户端记录。独立 TEST schema、附件与 Cookie；使用真实登录、主设备、禁止和恢复 API，不伪造在线状态。SIGINT/SIGTERM 或受控异常退出清理。后端自动化覆盖见 `tests/login-devices-isolated.pg.test.ts`（含历史迁移、并发唯一主设备、多设备 WebSocket、禁用撤销与跨账号拒绝）。
