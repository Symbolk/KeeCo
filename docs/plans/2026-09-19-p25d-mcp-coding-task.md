# P25d MCP Client 运行链：独立协议适配包

2026-09-19 12:19。与 P25d 格式层并行，后者独占 imports；本卡负责 MCP 实际
运行适配与持久调用事实，不替代平台安装/发布或整体 P25d 验收。

版本依据：[当日协议基线审查](2026-09-19-protocol-baseline-review.md)、
`tests/fixtures/protocols/sources.lock.json`、官方 SDK 的
[固定版本说明](https://github.com/modelcontextprotocol/typescript-sdk/blob/%40modelcontextprotocol%2Fclient%402.0.0/docs/protocol-versions.md)。
root 再核对官方发布与 npm integrity，安装精确 client/core 2.0.0；server 2.0.0
仅作开发测试对端。不依赖 internal 子路径，不修改 SDK 或固定官方档案。

## 单写入窗口

`packages/protocol-mcp/src/**`；`tests/mcp-runtime.test.ts`、
`tests/mcp-lifecycle.test.ts`、`tests/mcp-recovery.test.ts`、
`tests/mcp-pg.integration.test.ts`、`tests/integration/mcp-interop.test.ts`；
第一方 `tests/fixtures/mcp-host/**`；`docs/verification/P25d-mcp.md` 和候选
`P25d-mcp-schema.sql`。metadata/root references/lock 由 root 管理。

不改 imports、skills、plugin-platform、runtime/contracts、identity、其他协议、
Office、model-gateway、API/CLI 或前端。准确列出核心/凭据/宿主接点需求，
不靠类型断言、默认用户或第二执行账本绕过。无 PG/全仓 check/真实配置秘密/
生产数据迁移/提交发布。Node24路径固定，严格TS。

## 完整实现要求

1. 官方 Cordis Service/plugin 持有本域连接与流；组合根持有 Context、进程和
   borrowed pool。SDK 留在协议包，复用现有 InvocationContext/call/attempt/
   generation 关联，不新增跨协议框架或 Cordis 包装内核。
2. 以 **2026-07-28** 为新连接明确 pin 的默认档案；**2025-11-25** 仅作为显式
   兼容档案。核对新版 discover、每请求信封/HTTP语义与SDK默认legacy行为，
   不把 initialize 成功当新版证明。禁止错误版本静默降级或SDK自动启动未管控
   的stdio探测子进程。两种 transport 和各已公告profile分别给实际wire证据。
3. 真实 stdio 与 Streamable HTTP Client：发现、分页列工具、调用、进度、
   取消/失败、重连与关闭。生产stdio只消费批准的隔离宿主；第一方fixture
   direct child 不当不受信安全证明。HTTP目标和凭据归批准连接，限制redirect、
   origin变更、私有网络与出口权限，不能把远端包url直接当批准目标。
4. 每次连接/列工具/调用/重放/恢复复验当前tenant/workspace/subject kind+id、
   installation/release/operation grant及连接revision；未知/撤销/缺authority
   拒绝。版本升级或安装撤销后，旧缓存不得赋予新调用许可。工具名保留原文，
   内部能力ID映射确定且无碰撞，工具schema用于真实参数验证。
5. 内存与PG持久记录本地call/attempt/generation和远端连接/请求/观测关联、
   发送意图/摘要、发送领取及真实结果。原子唯一身份包括可信scope，不能用
   有限列表检查不存在；多实例同意图仅一次wire，异摘要冲突。断流/崩溃/超时
   发生未知副作用如实unknown，恢复不盲重发；远端取消请求不等于效果已停止。
   只持协议关联，不新建Run执行权威；tool annotations不授予副作用重试许可。
6. 凭据仅由scope-aware resolver提供，不读取process.env/.env；stdio受控env
   为显式输入。授权头/敏感字节不进错误、日志、持久结果或跨origin转发。
   OAuth issuer/绑定与缓存范围按固定规范落实；若真实凭据服务未有方法，
   给窄端口与明确接点，保留生产集成工作，不默认允许。
7. 新版 MRTR/input_required/inputResponses 的关联及轮数/大小有限，实际人工
   或策略审批端口默认拒绝且检查选项/nonce/主体/原attempt；取消和换代后的
   迟到响应不能恢复操作。采样/elicitation/roots等可选能力仅公告真正接通的
   部分，不把SDK自动handler的允许替代平台决策。规范允许的JSON structured
   output不能被旧object-only假设破坏。
8. 字节/帧/工具数/分页/并发/排队/超时/输出有界；背压不丢帧、不重拉迭代器。
   close停准入、结束排队、abort owned IO并等待流/child实际清理，失败可见；
   SDK.closed、父process exit、已发SIGKILL均不是全资源释放证明。不关闭借用
   pool，不因Cordis卸载伪取消已持久Run。初始化中途失败也要清理。
9. 提供具体 tool adapter 的domain接点与能力投影，报告与标准包hints如何由
   安装/资产平台转换成批准连接。核心 unknown receipt、服务主体或长期宿主
   缺口可复用现有待办设计，但要给精确接线方法，不能最终只交不可运行接口。

## 验收

- 官方SDK真实回环HTTP + 第一方受信child stdio：当前profile固定discover/
  wire，显式legacy互不混用；未许可版本、畸形信封、header/body不一致拒绝。
- 同工具跨scope同请求ID、特殊工具名、schema不合法输入、撤权后重放、并发
  领取、单次成功、副作用未知不重发、迟到代次、取消竞态与MRTR反例。
- 慢事件/慢consumer、超长已换行帧与跨块帧、断管、挂起启动/请求、关闭等待
  及dispose真实Promise，不用仅结构接口或spy次数代替实际行为。
- 候选表按pool search_path/database.schema隔离并用mcp_前缀，不固定全局
  schema。PG测试使用显式root测试配置和独占随机schema，编码者不得执行。
  最好直接应用候选DDL，避免fixture遗漏实际约束；清理确认所拥有资源。
- 包级构建/定向lint/format及memory/loopback测试由作者完成；root串行PG与
  最终npm check。报告区分官方SDK回环、第一方child和独立第三方对端；后者
  及生产bootstrap/凭据/隔离未完成时不得宣布整体互操作或P25d完成。

编码先读取本仓README/architecture以及当前A2A/ACP审查教训，但禁止修改它们。
完成实际实现与测试，不停在设计。API/CLI/安装平台及完整协议集成按冻结端口
由root继续协调，不把它们从原目标移除。
