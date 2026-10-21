# ZCode / WorkBuddy 本机认证复用实测

2026-10-21 更新：WorkBuddy 已实现原生宿主认证交接及 ACP 文件资源桥接，见 [实现与验收入口](2026-10-21-workbuddy-native-bridge.md)。下文保留直接启动 CLI 的失败诊断，不代表新桥接的状态。ZCode 的桌面登录交接仍未完成。

日期：2026-10-20。结论：**未接通，不能进入已有项目修改验收。**

本轮使用本机已安装程序和原有配置入口，尝试真实任务；没有启动模拟模型服务，没有设置替代 API Key，没有修改 KeeCo 默认模型，也没有从原应用的凭据文件中提取令牌。没有把安装、进程启动或协议响应计为任务完成。

## 实际结果

| 程序 | 实测入口 | 结果 |
| --- | --- | --- |
| WorkBuddy 5.8.3 / CLI 2.161.0 | 随附 CLI 的 A2A stdio，明确指定本机 `.workbuddy` 配置目录，禁止工具并关闭会话持久化 | `TASK_STATE_FAILED`；对端状态含认证／登录错误，未返回任务标记 |
| WorkBuddy，同上 | 在上述配置外增加原程序的 `CODEBUDDY_HOST=workbuddy-desktop` 启动标识 | 相同失败；不能据此判定用户在桌面应用中未登录 |
| ZCode 3.15.3 / CLI 0.16.9 | 随附独立 CLI，原 OS 用户 HOME、随包 Built-in Provider 配置、独立临时会话数据库及存储，guarded 模式并禁用工具 | 原程序退出码 1；`Model creation failed`，诊断原因 `Select a model before continuing`；未返回任务标记 |

ZCode 原有 Provider 配置没有 `defaultModelSelection`。这不证明桌面会话没有模型选择；独立 CLI 的默认选择与桌面会话选择不能直接视为同一项。未通过向原配置写入猜测的模型来消除该错误。

所有任务工作目录均为独立临时目录，结束删除，所启动进程均已关闭。尚未进入 KeeCo 的项目修改流程，因此本轮**没有**目录授权、批准写入、拒绝修改或撤权成功的新增验收结论。此前模拟上游验证的文件审批结果不替代本轮真实认证和真实任务验收。

## 已核对的接口边界

ZCode 当前随附 `app-server` 与独立 CLI 的认证责任不同。App Server 的 Provider Registry 不按独立 CLI 模式创建凭据提供方，而通过 `provider/updateAccountConfig` 和 `interaction/requestProviderRuntimeHeaders` 接受宿主能力。独立 CLI 可以管理自己的认证，但非交互提示词入口使用拒绝交互审批的 Permission Broker。因而不能简单改用 `--prompt` 后宣称保留 KeeCo 的逐次修改审批，也不能把私有凭据解析搬进 KeeCo 来填补宿主接口。

WorkBuddy 随附程序有桌面宿主向子进程提供认证保护能力的启动协议。本轮没有发现并验证可供 KeeCo 使用、同时复用当前桌面登录的公开授权委托入口。指定原配置目录后，真实 A2A 任务仍失败；当前证据不足以把失败进一步归因到某一种密钥格式、账号状态或网络故障。

后续接通须由原程序拥有认证和模型解析：原程序提供可授权的宿主桥接，或使用经验证支持独立认证和外部审批回调的正式执行入口。Cordis 负责协议适配、生命周期与 KeeCo 审批对接；不能将一个额外的包装层当作认证复用已经完成。

## 依据与复验记录

- 本机随附 CLI 的 `--help`、公开分发的程序代码、实际 A2A 返回状态与 CLI 退出诊断。
- [ZCode 官方认证启动逻辑](https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/packages/bootstrap/src/app/process-provider-registry-runtime.ts)及 [CLI 提示词入口](https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/packages/cli/src/prompt-command.ts)。源码主分支可能演进，本机版本行为优先以实测为准。
- [WorkBuddy CLI 身份与访问管理](https://www.workbuddy.ai/docs/cli/iam)；[CLI 协议入口](https://www.codebuddy.ai/docs/cli/cli-reference)。
- 本地脱敏结果位于 `.local/external-agent-setup-live/workbuddy-native-profile.json`、`workbuddy-native-host.json` 和 `zcode-prompt-native.json`。这些是失败诊断记录，不是通过报告。
