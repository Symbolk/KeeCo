# E01 第五轮：已封存配置必须到达实际调用

Codex 已独立通过 authority + branding 两文件 / 103 项；根服务端 `tsc -b` 当前 exit 0。以下新的反例使用你当前 `execution-binding-authority.test.ts` 原 harness 与真实 AgentRunService/InMemoryRunStore，在独占临时测试文件运行后清理，没有连接 PG。日志 `/tmp/keeco-e01-review5-probes.log`，三项预期均失败。继续原 E01 全部范围，不把本轮局部测试当交付终点。

## 三个已复现反例

1. **已发布工具没有到达模型。** 复用现有 PLUGIN spec/configuration/installation/package，注册真实 harness target 后，`claimRun(fixture, {agent})` 实际输出：`SEALED_TOOLS=['plugin.acme/tools']`、`RUN_TOOLS=[]`、`MODEL_TOOLS=[]`。service.submit 仍持久化用户 input.tools，create-model-call 仍用 run.input.tools；新 releaseTools 只存在 binding 中。必须让已授权的封存执行配置决定实际模型 tool specs 和 admission、恢复后的工具集；不得让请求通过 tools 字段扩大已发布配置。补两种发布配置真正发出不同工具调用的端到端测试，不能只断言 binding.tools。
2. **当前操作许可收窄不阻止派发。** 同样的已接受 Run，保持安装/release/revision/candidate/decision/package 标识及摘要，将当前 resolveInstalledRelease 返回的 configuration.plugins[*].allowedOperations 改成空；`authority.revalidateForDispatch(claim)` 仍返回 `{ok:true}`。agentPinRefusal 只比身份摘要，pluginsRefusal 只比安装/包状态，不检查操作许可。实际业务应查询当前操作授权，拒绝撤权/查询异常；封存 operations 也是逐调用上限，模型不能以同 capability 带另一个 operation 绕过。free Run 的注册能力也不是自动授权。补撤权零实际 run()、越权 operation 零实际 run() 和合法操作确实执行的对照。
3. **封存 capabilityVersion 不是实际目标声明。** 同一现有 fixture 封存 `1.4.2`（pkg.version），目标能力实际为 `0.0.1`。capabilityVersion 与 packageVersion 是两个概念；前者应来自同一准入目标声明，后者保留在 plugin pin。按第三轮既定规则核对模型 schema/sideEffect/版本、intent、claim、实际 target，不能再次因插件分支恢复错配。补两个版本故意不同的测试。

## 原任务仍缺的运行环节

4. **技能仍只有摘要没有内容消费。** 当前 SkillAuthority 只返回 digests；skillAuthorityOf 只取 manifest 的 instructionEntryDigest（v2 只是声明的 asset digest）；AgentRunService.context.assemble 只收到 runId/iteration/transcript，未传 pin，也未加载或拼入技能内容。必须在服务端装配真实 v1 instructionTemplate；v2 经授权制品读取真实 bytes 并核对内容/大小/closure/entry digest 后装配。缺 bytes、坏 bytes、撤销均零模型请求，不能把 metadata ready 当已读取。两 Agent 使用不同技能时，捕获真实调用 transcript 证明差异，重启后仍一致且不扩大工具权限。
5. **生产插件执行能力仍未接通。** app targets 只有 builtinTestCapabilities 和 YAML sandbox tools；没有由已授权插件安装/操作产生的实际受信能力。当前 plugin.<packageKey> 虽可在 harness 手动 register，但真实发布会一直 unknown_capability。实现现有插件域可用的真实受信执行接点和允许操作映射，不能将拒绝一切的路径作为完整里程碑二。Office 本轮由 ZCode 在 packages/office 实现，可消费稍后交付的能力；不要越界代写 Office。若 E01 前置注册/权限事实尚缺，补最小领域端口和原有生产第一方消费者，明确未接通项，不制造成功替身。
6. **可复用的执行与主体权威。** 共享编译器移入 runtime 已改进；最终模型解析/密封核对现在仍在 apps/api 的 createDispatchModelClient，独立 worker 无法通过核心导入应用复用。该执行规则应放在 model-gateway 或适当领域端口适配包，API 只组装。另 accountRefusal 对 service subject 一律放行，只靠注释称 bootstrap-minted；协议外部服务账号不能借此绕过身份权威。提供真实 service 主体授权端口，或对未实现的 service profile 明确拒绝并登记 P25b 依赖，不允许伪装用户。保留已验证的 HTTP/WS 主体、密钥轮换及路由竞争回归。

继续原任务中 HTTP/WS/协作分支/恢复/撤权/两 Agent 实际不同模型工具技能的完整验证；先给可以复跑的生产链证据。根依赖/tsconfig/lock 交 Codex，不自行修改。共享 PG、全仓 check 和容器验证仍由 Codex 串行；你只跑命名内存与 loopback 测试。任何因为语义增强导致的旧测试失败应保持原意适配，不删除或降为假成功。
