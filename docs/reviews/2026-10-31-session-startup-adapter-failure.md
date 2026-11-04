# 会话启动后持续进行中

## 用户要求与边界

用户提供截图 `/var/folders/7_/zbsy7vr55r36w6nf9cc1k0ym0000gn/T/codex-clipboard-a90f22f0-3448-47cc-972b-a3a68398f884.png`：发送“你好”，选择 glm-5.3-flash，57 秒仍显示进行中且无回复。按当前模型配置与使用上下文排查并修复。

范围：实际会话启动、插件能力装配、失败恢复与运行状态。保留授权、工具版本约束、账本与计量；不改日常模型配置、不向日常库写测试实体、不模拟模型、不提交或发布。

## 初始证据

- 日常宿主来自当前工作区 `apps/api/dist/local-entry.js`，由现有 dev.ts 管理。
- 只读查询定位会话 `01a19012-50bd-70cb-a0ed-0c2e57dd4157`，主运行 `01a19012-5928-76ab-ad0d-b14144beccda` 为 running，agent_calls 为 0。
- 后端每 5 秒重复 `session_plugin_adapter_changed`，来源 `session-adapter:connector:feishu-calendar`。绑定包含 2.0.0 的 list-calendars/read-events。
- 失败发生在 Harness 插件初始化前段，尚不能归因于模型服务响应慢。

## 验收与进度

核对目标装配与绑定版本，增加相关确定性边界回归（不模拟模型行为），在隔离存储中使用真实授权模型验证会话回复。记录实际通过范围与阻塞；同时确认日常原会话在正常恢复链路下的结果，不直接改写账本。

## 根因与修复

- 飞书原生日历声明为 2.0.0 并提供输入 schema，历史连接适配器仍为缺省 1.0.0／空 schema。同一个 ConnectorToolTarget 为避免授权语义冲突返回不可用，但未绑定工具已进入运行绑定。现在两个凭据入口复用同一组操作声明及原有日历协议；没有关闭版本、schema 或授权校验。
- 原初始化错误只释放 writer，恢复扫描每 5 秒重复失败。确定的插件绑定不兼容现在使用类型化错误，在释放原 writer 前通过原有带 fence 的 failUnrecoverableRun 收敛失败，保留重发提示；容量不足、外部 writer 和临时未知错误不混入这个终止分支。
- 工作区热更新后，原运行通过正常桥接恢复实际发出了请求，随后失败为 HTTP 400。只读复核并在隔离调用中取得服务明确拒绝：`max_tokens参数非法：限制数值范围[1,131072]`（1210）。默认 256000 超过该服务上限，不能归因于 Key、套餐或模型名称。
- 模型适配层对这种有结构、精确匹配的参数范围拒绝只重试一次，限值只降低；每次发送重新经过授权与推理预算检查，不重放中断流，不采纳任意错误正文，不改日常模型配置。

## 当前验证

- 服务端构建、定向 ESLint 通过；5 个定向套件 115 项通过，覆盖日历两入口共存、启动失败 fence 收敛、参数范围重试、拒绝重复重试及重试前撤权。确定性用例仅验证协议和状态逻辑，不作为真实模型验收。
- `.local/session-startup/model-probe.json`：使用日常目录只读授权解析、受信宿主原凭据解析器、隔离 SQLite 配额与计量记录，未复制凭据或改写日常数据。真实 glm-5.3-flash 先返回 400，按 131072 重试后 200，回复“你好！很高兴见到你。”，usage totalTokens=102；隔离数据已清理。
- 完整隔离会话已通过：`.local/session-startup/session-report.json` 为 `sessionPassed=true, cleaned=true, sourceReadOnly=true, pageErrors=[]`。真实本机宿主、独立 SQLite／附件／cookie／密钥，临时 relay 只转发同一授权模型网关的实际结果，不替代模型。主会话与标题各一次真实生成，均经过范围拒绝后的受控重试；主运行 `succeeded`、非空回复、刷新后仍可见。截图 `.local/session-startup/conversation.png` 已目视核对，不再有进行中状态，输入框恢复发送操作。
- 浏览器首轮因 `networkidle` 等待持续轮询而超时（该轮账本已成功）；修正为导航完成后等待实际回复，第二轮完成刷新验证。当前 relay 使用真实非流式上游结果，未将此验收表述为逐帧流式验收。
- 最终完整 lint（仅既有 5 条 warning）、全仓 typecheck、服务端构建通过。另有更早启动的全量 Vitest 仍运行，为避免争用共享测试库未并行启动 `npm run check`；全量后端／前端测试与全仓格式检查未宣称通过。
- 日常工作区已由现有 dev.ts 自动编译热更新。原日常消息在首次修复后正常恢复、收到参数 400 后已失败；最终修复不自动重发这条已结束消息，用户可重新发送。未改日常配置或直接改写账本，未提交或发布。

## 追加：可选插件故障隔离

用户原话：“这就是问题，飞书日历作为一个插件，为什么会如此严重的仅仅因为一个版本冲突就导致不可用？”

前轮将确定的启动失败终止，仍未消除可选连接器与聊天启动的强耦合。自动发现的连接器全部进入绑定，sessionPluginAdapters 将它们与明确选择的执行依赖同等对待，任一异常向上抛出。

本轮范围：普通会话自动提供的未绑定连接器工具在缺失、版本冲突或初始化异常时独立不可用，保留其他工具与正常聊天；不修改封存绑定、不换用新版本、不跳过调用时版本／schema／授权校验。明确选择的连接、发布智能体与工作流的依赖、核心安全服务仍保持原来的严格失败边界。异常工具从可调用目录撤回，并向当前运行提供准确的不可用事实，不能假称操作成功。测试覆盖隔离、其他工具、恢复与严格依赖；实际模型验收使用独立存储并故意制造插件契约冲突，不替代模型响应。

实现：`sessionPluginAdapters` 对普通会话中自动发现的 unbound 连接器逐工具隔离；注册失败撤回该工具的局部注册，同连接器其他正常操作继续保留。不可用能力通过当前运行上下文准确提供给模型，同时记录不含服务端异常正文的告警。原有绑定保持不变，不自动切换版本；后续恢复相同契约时新作用域可直接使用。显式连接、agent、agentDebug、graph、安装插件及会话模块不进入可选分支。

隔离真实验收：只在临时宿主实例中把旧飞书日历声明改为 1.0.0，原生声明仍为 2.0.0；`.local/session-startup/isolation-report.json` 记录原封存的两个 2.0.0 工具仍在绑定中，`unavailableContext=true`、`calendarOffered=false`、`sessionPassed=true`、`cleaned=true`。真实 glm-5.3-flash 回复普通问候，账本 succeeded，浏览器刷新后回复仍可见且无页面异常。已目视核对 `.local/session-startup/isolation-conversation.png`。首次验收脚本只在 system 消息查找运行上下文，漏掉实际 user 上下文而断言失败（该轮真实会话也成功）；修正读取范围后重新完成验收。

边界：本轮修复的是普通会话的可选连接器装配故障隔离，不宣称所有 Cordis 模块、任意执行引擎或核心安全服务已具备同等隔离。未改日常数据、模型配置或直接重发用户原消息。

定向回归：`session-plugin-composition`、`feishu-native-calendar`、`native-connector-dispatch` 共 128 项通过，覆盖缺失、版本变化、声明抛错、缺失 schema 的隔离；同连接器正常工具仍可用；原契约恢复后重新装配；显式连接、agent、agentDebug 和 graph 的必需依赖仍拒绝启动；原生连接器调用时授权与版本校验不变。测试只证明协议与治理边界，模型行为由上述真实调用验收证明。

日历任务真实验收：保持同样的真实版本冲突，发送读取今天飞书日程的请求。`.local/session-startup/isolation-calendar-report.json` 为 `sessionPassed=true`、`calendarOffered=false`、`unavailableContext=true`、`cleaned=true`、`pageErrors=[]`；实际模型明确说明无法读取飞书日历，没有返回编造日程，回复后会话结束。浏览器刷新后仍可见，截图 `.local/session-startup/isolation-calendar.png` 已目视核对。首轮浏览器断言错误地将原始 Markdown 作为完整页面文本，修正为实际渲染文本后再次使用真实模型完成验收。

全仓检查：实际执行 `npm run check`，lint、typecheck 通过；后端 `native-process-recovery.pg.test.ts` 88 项中 66 项失败（日志 `.local/session-startup/isolation-check.log`）。发现这一失败后中止后续全量运行，退出码 130，不宣称全仓 check 通过。进一步只运行压缩边界两项，均复现失败：预期 `paused/compaction-written`，实际 `done/failed`，账本错误 `bridge_receipt_failed: Context window exceeded`，见 `.local/session-startup/isolation-recovery-failure.log`。该 fixture 未使用本轮的可选连接器装配分支；没有未经基线对照便将所有失败断言为既有问题，也未扩大本任务去修改压缩恢复实现。后续全量前端测试、完整构建及全仓格式检查未完成。

最终状态：本轮可选连接器隔离实现、服务端构建、lint、typecheck、128 项定向回归、本轮文件格式检查、普通聊天及日历不可用反馈的真实模型与浏览器核验均通过。全仓恢复测试失败仍待处理。所有真实调用验收的独立 SQLite／附件／cookie／宿主资源已清理；未修改日常数据和配置，未提交或发布。
