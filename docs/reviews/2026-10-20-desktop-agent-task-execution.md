# ZCode 与 WorkBuddy 桌面任务执行验收

后续同日更新：本机配置复用、无需默认模型的直接委托、已有项目目录授权及分项验收结果见 [当前验收记录](2026-10-20-external-agent-native-configuration.md)。下文保留前一阶段的验收事实。

日期：2026-10-20。本次将两个已安装应用从仅扫描推进到真实任务执行，统一使用 KeeCo 共享会话、Cordis 能力装配、账号授权、Run／Call 绑定与持久回执。云端 Web 不装配外部运行能力。

后续同日已接通文件创建、代码编辑和逐次统一审批；该能力与实际拒绝／取消验收见 [文件审批记录](2026-10-20-external-agent-file-approvals.md)。下面保留最初只读任务阶段的验收边界。

## 已接通的接口

| 应用      | 本机验证版本            | 执行接口                                          |
| --------- | ----------------------- | ------------------------------------------------- |
| ZCode     | 应用 3.15.3，CLI 0.16.9 | App Server，ZCode Protocol v1；Cordis 适配        |
| WorkBuddy | 应用 5.8.3，CLI 2.161.0 | A2A 1.0，官方混合 stdio 模式；Cordis 管理生命周期 |

WorkBuddy 使用 `SendMessage`、`GetTask`、`ListTasks` 和 `CancelTask`；任务与 context 必须匹配，只有实际 A2A 终态可完成外部调用。ZCode 通过 capabilities、创建会话、订阅、发送、停止与终态事件接入，不冒充 A2A／ACP。未验证版本保持安装可见、执行禁用，没有静默协议降级。

使用入口：设置 → 本地智能体 → 填写 Chat Completions 服务地址、API Key 与完整模型名称 → 保存；允许对应委托能力，在共享会话选择 `@zcode` 或 `@workbuddy`。KeeCo 自身的会话编排模型仍需可用。

## 安全和数据边界

- API Key 复用账号／提供方绑定的加密凭据库，不写外部普通配置或传入外部环境；宿主模型代理在已校验的目标 origin 注入认证，只接受固定请求路径与配置模型。外部程序仅获得单次代理认证及非秘密占位值。
- 使用现有 macOS OS 隔离宿主；拒绝 fork、非授权文件根目录和网络出口。ZCode 仅可在宿主临时目录建立运行所需 Unix socket；WorkBuddy 仅增加实际 Electron Framework 可执行映像权限，未开放任意执行文件。
- WorkBuddy 内部服务使用单次随机密码，启动后验证会话 API 匿名访问失败，再发送任务。
- 每次调用独立 profile／外部会话，任务目录按账号与 KeeCo 会话隔离。读取类工具开放，额外权限默认拒绝。没有读取用户常用配置、登录文件、外部历史或长期记忆，也未接管已有应用进程。
- 派发前、执行期间及返回前复核授权。撤权后不返回结果，但保留已经确认的完成回执；不把它改成未知后重发。发送后断线、无终态或无法确认进程释放时保留 unknown，阻止盲目重试。取消请求本身不是停止证明。
- KeeCo 记录的是协议报告与宿主可观察、可强制的边界，不保证控制任意外部私有活动。尚未自动导入外部文件产物或同步长期记忆。

## 验收证据

使用独立 SQLite、附件目录、cookie、随机主密钥与临时 profile；没有向日常数据库写测试实体，也没有复制已有个人凭据。

1. 两个本机真实安装程序均在隔离宿主中发送模型请求，得到确定性文本并提交终态。
2. 分别通过公开配置 API、KeeCo 原生会话编排、能力授权及单次审批执行完整链路。共享 Run 为 `succeeded`，外部回执为 `completed`，返回 `KEECO_ZCODE_OK`／`KEECO_WORKBUDDY_OK`。
3. 本轮定向回归覆盖协议身份、版本门禁、去重、失联、撤权、取消、清理、模型代理认证、文件与 Unix socket 隔离及共享输入／配置表单。服务端及客户端 TypeScript、定向 ESLint 通过。

证据位于 `.local/external-agent-setup-live/` 的 `zcode-installed-wire.json`、`workbuddy-installed-wire.json`、`zcode-tasks.json`、`workbuddy-tasks.json`。`report.json` 记录宿主注销、关闭与隔离数据清理，需核对 `cleaned=true`。

外部程序与协议执行是真实的，KeeCo 编排模型及上游模型服务使用本机模拟服务。**没有完成真实远端账号、推理质量、额度、费用验证。** 尚未验收 Windows／Linux、其他应用版本、写文件任务、外部任务跨进程恢复及取消中断的真实远端场景；这些限制不能从构建或模拟测试推定通过。

## 协议资料

- [CodeBuddy CLI 接口](https://www.codebuddy.ai/docs/cli/cli-reference)
- [WorkBuddy 混合 A2A／stream-json 支持](https://www.workbuddy.ai/docs/cli/release-notes/v2.144.0)
- [WorkBuddy A2A 1.0 任务产物](https://www.workbuddy.ai/docs/cli/release-notes/v2.150.0)
- [ZCode 官方项目](https://github.com/zai-org/ZCode)
