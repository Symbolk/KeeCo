# ACP 核心集成实施交接：可信多轮历史与长期隔离 stdio

2026-09-19 12:05 Asia/Shanghai 源码快照。此计划补齐 [P25c 编码卡](2026-09-19-p25c-coding-task.md) 的核心集成；不是缩小范围或宣布协议包完成。依据 README、architecture、[P25c API 审查](../verification/P25c-api-review.md)、当前 protocol-acp / agent-runtime 和 P07 源码。没有运行 PG、联网重查版本或修改业务代码。

最终交付仍是 ACP stable v1 双角色、真实多轮上下文、跨进程恢复、权限执行、已证明隔离的外部Agent stdio及CLI生产接线。暂时拒绝未具备安全条件的连接是阶段边界，不是完成标准。

## 1. 当前接点与必须替换的临时实现

| 当前实际位置                                                  | 已存在能力                                                                                                 | 此次集成缺口                                                                                                 |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `packages/protocol-acp/src/agent.ts`                          | session/turn→Run、prompt与恢复、load/resume在途实现                                                        | runTurn和恢复均从协议表promptText/outputText调用composeTurnPrompt；load也从文本副本回放，不能作为Run权威历史 |
| `packages/protocol-acp/src/mapping.ts`                        | composeTurnPrompt把User:/Assistant:拼成一个字符串                                                          | 丢失真实角色、toolCalls/toolCallId及工具结果结构；需要从生产路径移除                                         |
| `packages/agent-runtime/src/domain/driver.ts`                 | DriverTranscriptEntry已有user/assistant/tool、toolCalls、toolCallId、toolName；driverState入Run/checkpoint | 应复用这些记录，不另造聊天执行账本或用历史文本冒充system指令                                                 |
| `agent-runtime/src/service.ts`、`context.ts`                  | submit固定scope、不可变binding；模型上下文由现有AgentContextComposer派生                                   | 没有可信历史引用入口；既有RunSubmit只有当前prompt/tools/budget/idempotencyKey                                |
| `protocol-acp/src/client.ts`                                  | AcpAgentHostPort.spawn、信任分类、第一方fixture路径                                                        | `isolation:'os-isolated'`字符串声明不是隔离证明；spawn参数缺可信主体/工作区/策略及资源所有权凭据             |
| `protocol-acp/src/transport.ts`                               | 字节适配、AcpChildProcess、第一方direct spawn在途实现                                                      | direct spawn会继承process.env；killTree声明等待树退出却仅等待父进程exit，不得用于生产不受信Agent             |
| `agent-runtime/src/execution/isolated.ts`、`isolated-host.ts` | P07固定Node模块run(input)，自有fd3协议；Seatbelt工具执行                                                   | 没有长期外部stdio进程公开端口；现有私有killTree在2秒后无条件resolve，父exit不证明整树清理                    |
| `apps/cli/src/index.ts`                                       | 配置、迁移、诊断等命令                                                                                     | 尚无ACP生产命令；各业务领域必须从领域包复用，不复制apps/api装配或让core反向import app                        |

仓库当前没有 `packages/plugin-host` 包。此计划不新建第二宿主框架或Cordis runtime；在现有agent-runtime执行宿主目录增补具体进程资源能力，协议包只依赖明确业务端口。

## 2. H1：Run权威历史引用（E01负责，需等待文件释放）

### 2.1 最小数据形状

在 `agent-runtime/src/execution/history.ts` 新建无ACP SDK依赖的领域类型与读服务：

- `RunHistoryReference`：runId、leaseGeneration、driverVersion、该Run原生transcript的规范digest。仅指向同会话已接受的前序Run；源Run内容仍在RunStore，不复制为可写协议transcript。
- `AcceptedRunHistory`：有序references、规范digest、history policy version。必要的session/turn关联由服务端不可变origin引用携带；不是客户端任意runId列表。
- `RunHistoryReader`：输入当前可信principal、目标Run/前序references，读取RunStore，验证scope/owner或显式委派、源版本/digest、可见性及当前撤权，返回保留角色的DriverTranscriptEntry。内部对缺失/越权/漂移给出明确拒绝，不返回空history假成功。

通过 **SubmissionContext（服务器私有入口）** 增加已接受历史引用；不把history或principal放进公开RunSubmit wire，不把ACP类型放进contracts。Core仍复验引用身份、完整性和scope，不能因为来自某个TypeScript对象就信任。

RunRecord/SubmitRunInput持久保存acceptedHistory（旧行默认空）。当前prompt原样保存，只表示本轮用户内容。submission digest同时覆盖历史引用摘要与当前prompt/tools/budget/principal，防止同幂等键换历史却被replay。

### 2.2 处理顺序与崩溃窗口

1. ACP认证/当前授权→原子领取session下一turn，保留connection generation和序号。
2. ACP从其**有序turn→Run关联事实**取得前序runIds；domain history reader验证并生成规范references。前序未结束时不越过顺序执行；unknown副作用不能当已完成成功历史驱动自动续执行。
3. 协议turn可持久保存准备好的references/digest与当前已接受用户输入，用于提交前崩溃重试。这是引用/输入事实，不是第二份Run transcript。
4. AgentRunService.submit以确定性业务key保存Run输入、binding和acceptedHistory；同key同digest唯一，异digest冲突。
5. 协议turn绑定Run。若步骤4后、步骤5前崩溃，先用**精确scope+idempotencyKey查询**找到既有Run，验证origin/digest后补绑定；不得扫描有限1000条列表，也不得从最新history重新拼提示后重发。
6. 所有恢复采用已持久准备事实；原发布revision/binding继承规则走E01 existingBinding复验，不能因新发布/默认模型改变而静默换执行语义。

因此RunStore需要最小精确读接口 `getRunByIdempotency(scope, key)`（实际唯一域应与现有SQL约束一致），并在memory/PG一致实现；查询只交领域服务内部，公开读取仍经权限边界。

### 2.3 模型上下文与load回放

在服务创建模型call前，通过history reader加载当前Run固定references，拼接 **前序Run自己的原生transcript + 当前Run transcript**，再交现有AgentContextComposer做预算内派生。前序Run的history references不能再次递归展开，否则第三轮重复第一轮。模型call本身已有持久输入，可保存当次派生transcript和history digest用于追溯；它是既有调用事实，不成为独立历史权威。

不得把User:/Assistant:文本重新塞进单个user/system字段；保留工具调用id、参数、对应结果及顺序。组合多个Run时如果模型provider要求toolCallId全局唯一，仅在派生视图中采用稳定runId前缀并同步引用，保留原值可追溯；不得改源账本。

load使用同一history reader按当前权限从各Run投影用户/assistant/tool updates；resume恢复关联但不回放。协议表outputText若保留只能为有digest/version的可重建展示缓存，不能供下轮模型/恢复/load权威读取。对历史缺失或授权撤回明示失败/受控裁剪策略，不能拿缓存绕过撤权。

预算分别覆盖当前prompt与累计context，不应因把全部历史塞进20,000字符prompt而错误拒绝合法多轮；超预算交现有context策略并记录派生信息，不能静默截断工具调用一半。

### 2.4 可信scope与运行主体

AgentRunService目前scope固定。最小接线选择：bootstrap按已认证tenant/workspace创建或取得已有scoped领域服务，ACP连接只绑定该服务，并在每次操作复验scope一致；未知scope拒绝。复用官方Cordis子context的资源管理，不新建runtime/DI类。若未来缓存多个scope，缓存预算、退出所有权显式实现，不能无界每连接创建pool。

AcpAuthorizationPort.executionPrincipalOf必须由真实host认证来源生成，当前agent.ts绕过该port直接调用默认trusted-local mapper的路径应改接。trusted-local只适用于真正本地认证来源；外部身份若需acp-stdio provenance，由E01给PrincipalSource补明确literal及回归。业务主体服务账号由P01权威提供；协议不替它造默认服务账号。

## 3. H2：ACP接线（现有P25c writer可先做）

只改其原有protocol-acp及命名测试范围：

- 定义注入的run history / scoped execution依赖接口，支持采用上述Run领域对象；接口草案先与E01确认，再使用具体公开导出。临时测试port必须标测试，不能当生产实现。
- 去掉composeTurnPrompt生产依赖，当前prompt与history references分别传输；load也改为注入权威projection，core未接好时不公告未经证明load能力。
- store只保存session/连接/有序turn/Run关联/准备references/传输及权限事实；修正幂等域包括role+peer+可信scope+session+turn及确定性digest，不能依赖JSON-RPC id。
- 动态更新与permission以connection epoch+session+turn+toolCall关联；取消/换代后晚到响应只能归档，不推进下一轮。
- 每连接已经授权的profile保持agent安装/release pin语义；每轮由E01复验当前授权，不能从客户端_meta接收安装ID。

在H1未接好时，可以继续完成SDK stdio、状态机、并发/未知结果/close、permissions等独立工作；不得以空history、伪echo或全拒绝结束P25c。

## 4. P07-L：长期隔离进程资源（P07 owner，明确交接后实施）

### 4.1 最小端口与依赖方向

在agent-runtime/execution新增具体 `process-host.ts`，暴露不含ACP SDK的 `IsolatedStdioHost` 与 `OwnedStdioProcess`。协议包AcpAgentHostPort由bootstrap用很薄的结构适配连接；core不能import protocol-acp。

启动输入来自审批registry与当前授权，不接任意协议body：

- 已批准executable真实路径/版本或内容摘要、args与受控env引用（不是任意shell串）。
- 可信tenant/workspace/subject、connection/owner标识；workspace root与已批准额外root的规范实际路径。
- 已审核isolation profile id/version、网络策略、可读/可写路径、可执行白名单、资源限额与诊断预算。
- 取消signal与启动/退出期限；密钥通过独立授权resolver按最小范围注入，不继承API process.env，不写入会话/诊断。

返回真正拥有的stdin/stdout/stderr byte streams、准确exit结果、实际策略能力记录及 `close(): Promise<cleanup result>`。结果应区分已确认清理和未确认失败；timeout不能返回released=true。连接无论正常/部分初始化/异常都只有一个owner负责回收。

`AcpAgentHostPort.isolation`字符串仅供报告，不能让任意普通spawn实现自称隔离；bootstrap只构造经过平台能力探针/政策检查的可信实现，调用时检查当前要求是否被满足。第一方fixture路径继续可用但不可悄悄提升外部registry条目的trust。

### 4.2 复用P07的具体方式

从现有isolated.ts提取与修正平台政策/进程清理的私有代码到同目录具名helper（建议 `sandbox-policy.ts`、`process-lifecycle.ts`），供原IsolatedProcessTarget与新长期stdio host共享。保持原工具fd3协议与host不变，不把ACP灌入isolated-host的init/call协议，不复制另一份Seatbelt字符串造成两套政策漂移。

原Seatbelt默认广泛可读、deny已知敏感路径、禁止网络、exec仅Node，不能直接宣称支持任意外部Agent：

- 按已批准Agent运行时/依赖最小读目录、工作区读写授权、凭据禁止读取、socket禁止访问、exec名单明确政策。
- 远端模型Agent需要网络时，只通过经验证的受控egress策略开放指定服务；没有可验证目标级egress能力就保留该peer未启用，并继续补相应平台能力。禁止用全网放开假装完成隔离。无需为首个生产切片支持任意命令，先证明至少一个真实可用批准Agent的完整能力profile，再明确其余profile缺口。
- CPU/内存等不能由现有Seatbelt实施的要求必须在平台adapter声明不支持并阻止要求该能力的部署，后续用实际OS能力补齐；不能把Node timer称为资源隔离。
- macOS先完成当前可运行平台实际证明；Linux/Windows实现/测试继续按总迁移目标推进，未实证能力不得默认启用。

### 4.3 实际进程树退出

修复原killTree的2秒即resolve与父exit即成功假设。为长期宿主按平台建立可终结且不可逃逸的containment（或禁止不受控子进程/setsid逃逸）；stop admission→通知/关stdin→宽限→杀整个owned containment→确认其成员与pipe句柄释放→清scratch。

父进程先退出但后代继续存活必须覆盖；只对-PID发信号、观察父exit、或process.kill(pid,0)一次都不是通用整树证明。若containment无法证明，明确cleanup failure并保留诊断/回收责任，不能假装dispose完成。官方Cordis effect返回该实际清理Promise，既有Run按持久状态恢复，不因进程清理伪成功/伪取消。

## 5. P24/P07 工作区能力与权限（不因当前缺port而删范围）

协议包保留文件/终端接点，消费最小领域port，不能自己直接fs/shell。具体实现放在现有 `agent-runtime/src/execution/workspace-files.ts`、`workspace-terminals.ts`（新文件），共享中性授权输入在 `workspace-access.ts`（新）；这里仅执行已注入业务权威批准的操作，不维护新角色/授权数据库。P24提供资源引用/制品解析，不能因此给执行宿主任意文件权限：

- 文件输入附可信session/turn/owner与操作授权，路径必须在真实root内，防符号链接/路径替换竞争；可实施策略包括OS隔离内操作和不跟随链接的安全文件打开，不能仅先realpath再普通write声称无TOCTOU。
- read/write各自大小上限、编码、行范围与原子写语义；resource_link默认只是用户引用，内容解析必须同授权路径，不把远端URI自动fetch为可信指令。
- terminal拥有opaque handle并绑定session/turn，支持create/output/wait/kill/release整个集合后才公告terminal=true；args用argv，env来自政策允许集合，cwd不能扩大scope。output有字节与UTF-8边界预算；release确认资源释放。
- request_permission是业务审批决定，不等同OS隔离。批准只作用本次toolCall/操作范围；长期授予走既有授权权威和撤销，之后每次操作重新检查。恶意Agent忽略拒绝时，OS/files/terminal边界仍阻止对应效果。

这些实现可在P07长期host稳定后并行于H1模型历史，但其文件所有权需单独交接。单纯声明false并拒绝全部文件/终端请求只能记“待集成”。

## 6. 出站ACP与本地Run调用的最小关联

现有ExecutionReceipt没有unknown outcome（仅succeeded/failed/timed-out/canceled），而Run CallStatus已有unknown。先完成协议client的持久意图、wire发送标记、远端session/turn/终态观测；再由E01为external-unknown调用增加明确“结果未知”的结算入口/回执语义，保持现有F2代次归档与F3屏障。

不需要新通用协议执行框架。可增加具名ACP执行target/适配器，由核心claim生成的runId/callId/attemptId/generation/invocation传入；上层registry决定能力ID和target要求。只有明确remote end_turn/拒绝/取消证据才能相应结算；断管/超时不能伪failed并触发自动重试。重复同attempt投递读既有意图，绝不重发unknown；旧generation更新只归档。具体Receipt/AttemptStatus迁移由E01统一修改contracts、store与服务，不由协议writer强转。

## 7. 精确文件所有权与实施顺序

下表是**交接申请**，不自动撤销正在工作的writer所有权。集成人核实原owner已释放指定路径后再发新任务；source/dist构建也要避免互相覆盖。

| 工作包             | 负责者/可开始条件                                                                                                                    | 写入范围                                                                                                                                                                                                       | 不可触碰范围                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| H1 可信历史与scope | E01原writer完成当前review后顺序领取；或明确释放后单一新owner                                                                         | agent-runtime/src/execution/history.ts（新）、resolver.ts、binding.ts（若来源新增）、service.ts、context.ts、domain/state.ts、store/{port,memory,pg}.ts、index.ts；必要领域历史测试与候选SQL                   | protocol-acp、identity、API大图、其他协议；domain/driver.ts仅确有缺口才另列，现有角色结构足够 |
| H2 ACP接线         | 当前P25c writer；接口可先准备，核心行为依H1                                                                                          | protocol-acp/src/{agent,client,authz,mapping,types,store,permissions,transport}.ts及其新pg/plugin/export；既有ACP命名测试/fixtures与报告                                                                       | E01全部现有文件、P07、CLI/root metadata                                                       |
| P07-L长期host      | 首先让E01明确释放新增execution/process-host.ts、sandbox-policy.ts、process-lifecycle.ts及对应新测试/fixtures；后续共享旧文件串行窗口 | 上述新文件；整合窗口再改execution/isolated.ts、index.ts与tests/isolated-host.test.ts                                                                                                                           | service/store/binding等H1区域、protocol-acp writer区域；不能自行修改isolated-host协议         |
| W工作区能力        | P07-L owner或独占工作区服务owner，明确port后                                                                                         | agent-runtime/src/execution/workspace-{access,files,terminals}.ts（新）；tests/acp-workspace-access.test.ts与tests/fixtures/acp-host/workspace/（新增子目录，先从P25c fixture范围切出）；共享index由集成人收口 | ACP内部权威、未释放P07文件、前端                                                              |
| R远端unknown结算   | E01在H1后顺序或独立不重叠窗口                                                                                                        | contracts/src/index.ts、agent-runtime domain/state、store/port/memory/pg、service、target与专门回执测试                                                                                                        | 其他协议和API，禁止协议writer抢改                                                             |
| I生产集成          | root集成窗口，H1/P07-L/H2达到可验收后                                                                                                | apps/cli/src/acp.ts（新）、index.ts的薄命令装配；必要config schema、workspace metadata、forward migrations、应用bootstrap连接；领域依赖明确                                                                    | 不将业务实现塞进CLI或API，不改前端，不读真实secret                                            |

H1和P07-L可通过**提前缩小文件锁**并行：H1占service/store/history等，P07-L只占新process文件与测试；isolated.ts和共享index.ts由E01/集成人最后串行合并。新增文件位于E01当前广义目录也要先确认释放，不能假定“是新文件所以无人拥有”。

现在无需等共享代码即可准备的工作：P25c SDK/permissions/回压/异常回归；历史双轮/重启/角色工具样例；进程树父先退出/阻塞stderr/拒绝越界/绕过权限等第一方fixture；候选SQL设计、端口类型提案与验收脚本。业务实现只有上表文件锁确立后才开始。

## 8. 验收顺序与具体证据

1. H1内存与root串行真实PG：同key异history冲突、精确恢复、跨主体前序Run拒绝、源generation/digest漂移拒绝、当前撤权阻止模型调用。
2. 真实AgentRunService + recording model：第1轮包含assistant工具调用/真实工具结果；第2轮模型实际收到原角色序列和本轮user，且无User:/Assistant:拼接；第3轮不重复历史；进程重建后保持相同pin与内容。恶意历史文本不能升格system。
3. ACP官方Client→本服务load回放/双轮，以及本Client→批准Agent真实stdio双轮；明确in-process SDK回环、第一方fixture子进程、实际外部Agent三种证据，不互相替代。
4. P07-L真实OS：未授权读secret fixture/写越界/访问socket/exec逃逸/网络目标被拦，批准工作区操作可完成；父先退出后代仍活跃、超时、启动失败、stdout污染与慢consumer时close等待实际资源释放。运行限额能力逐项有实际证据。
5. 文件/终端+permission：拒绝与撤销实际零被拒操作；allow_once不延续，迟到允许不作用新turn；CLI协议stdout无日志，stderr脱敏限额；未支持profile明确拒绝但已支持profile有成功业务证据。
6. 远端ACP断管/超时留下unknown、重复投递不重发；迟到结果仅归档正确generation；主动取消请求与远端已取消证据分开。
7. root统一迁移号/metadata和最终npm run check、相关集成、生产CLI启动/关机门禁；P25c整项必须等上述真实多轮/隔离/接线完成后才勾选。
