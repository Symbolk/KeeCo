# 开源智能体沙箱实现对比

核对日期：2026-10-10。依据官方文档、源码及本地参考仓库；本次未部署这些项目，结论不代表隔离强度已经实测。以下将上游实现事实与 KeeCo 建议分开记录。

## 实现对比

| 项目 | 实际隔离与执行方式 | 适用范围与借鉴点 |
| --- | --- | --- |
| Codex（Linux） | bubblewrap 建立文件系统视图和命名空间，seccomp 限制系统调用；按策略开放可写目录、屏蔽敏感路径；受限网络使用独立网络命名空间，可通过受控代理访问外部服务 | 适合本机命令工具；借鉴路径权限、网络策略和执行前能力检查。不能直接视为云端多租户容器平台 |
| OpenHands Software Agent SDK | `DockerWorkspace` 启动包含 agent-server 的容器，通过远程 Workspace API 执行命令、操作文件；有启动健康检查和容器清理 | 适合需要持续操作文件、终端的智能体；借鉴 Workspace 与运行后端分离。网络和挂载可配置，使用 Docker 不等于默认断网 |
| DeerFlow | Provider 可选本地执行、AIO 容器及 provisioner；按需申请环境、复用并回收；容器提供命令、文件、浏览器等能力 | 借鉴按需创建、空闲回收和同一环境内的工具协作；Local 模式不能当作安全隔离 |
| OpenSandbox | 独立控制面管理环境生命周期，沙箱内 `execd` 提供命令、文件等执行接口；支持 Docker、Kubernetes 等后端，网络控制独立处理 | 适合需要统一管理大量环境的平台；借鉴生命周期与执行协议分离，后续可作为 KeeCo 的一个后端 |
| Dify Sandbox | 面向代码节点的独立执行服务，以 Linux seccomp、chroot 和受控运行环境限制代码执行 | 更适合短时 Python/JavaScript 计算，不宜直接替代完整的智能体文件、终端工作环境 |

来源：[Codex Linux 沙箱](https://github.com/openai/codex/blob/main/codex-rs/linux-sandbox/README.md)、[OpenHands DockerWorkspace](https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-workspace/openhands/workspace/docker/workspace.py)、[DeerFlow 配置](https://github.com/bytedance/deer-flow/blob/main/backend/docs/CONFIGURATION.md)、[OpenSandbox 架构](https://github.com/opensandbox-group/OpenSandbox/blob/main/docs/architecture/index.md)、[Dify Sandbox](https://github.com/langgenius/dify-sandbox)、[Dify Sandbox 实现说明](https://github.com/langgenius/dify-sandbox/blob/main/FAQ.md)。

## 不能直接照搬的默认值

- DeerFlow 提供 open、isolated、allowlist 网络模式，兼容默认值不等于最小权限。allowlist 通过隔离网络和代理共同约束出口；只给命令设置代理变量不足以阻止绕过。其 AIO 浏览器兼容配置包含放宽 seccomp 的选项，不应覆盖 KeeCo 已有的容器限制。[配置说明](https://github.com/bytedance/deer-flow/blob/main/backend/docs/CONFIGURATION.md)、[容器启动源码](https://github.com/bytedance/deer-flow/blob/main/backend/packages/harness/deerflow/community/aio_sandbox/local_backend.py)
- OpenSandbox 的网络策略还受运行后端影响；预热池、服务网格、不同容器运行时存在适配条件。Docker 后端与可选 microVM 后端不应被当作相同隔离级别。[网络隔离说明](https://github.com/opensandbox-group/OpenSandbox/blob/main/docs/architecture/network-isolation.md)
- Dify 本地参考版本的 sandbox 开启网络，并设置 SSRF 代理与内部网络；不能概括成“Dify 沙箱默认完全断网”。chroot 本身也不是完整安全边界。[固定版本 Compose](https://github.com/langgenius/dify/blob/a3265f722e0962a0379ee3a8f9c43b3a81c3bb42/docker/docker-compose.yaml)
- OpenHands 当前上游 DockerWorkspace 将服务端口绑定到回环地址，并有会话 API Key 处理；本地较早快照与当前主分支存在差异。使用远程服务时仍需核对实际部署的鉴权和可达范围。[当前源码](https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-workspace/openhands/workspace/docker/workspace.py)

## KeeCo 当前缺口

已有项目沙箱并非空白：`packages/execution-plane/src/project-sandbox.ts` 使用 Docker，设置断网、只读根文件系统、移除 capabilities、禁止提权、CPU/内存/进程限制，仅挂载项目目录，并提供超时和清理。

但智能体执行走另一条通道：`packages/agent-runtime/src/execution/isolated.ts` 的 OS 隔离实现目前依赖 macOS Seatbelt；`packages/execution-plane/src/harness/workflow-runtime.ts` 对需要沙箱的图执行要求实际隔离通道，且当前不接受明确指定的 docker/opensandbox provider。

所以 Linux 测试环境的 422 反映的是：**项目 Docker 沙箱与智能体调试执行通道尚未接通**。修改错误文案只能解释失败，不能补齐执行能力。不能把一个隔离布尔值改成 true，或回退到宿主执行来绕过检查。

## 建议路线（尚未实现）

1. **先统一执行接口，接入现有 Docker 能力。** 参考 OpenHands 的 Workspace 分层，让命令、文件操作通过同一沙箱接口执行；保留现有硬化参数。已有项目 runner 按命令创建环境，智能体若需要持续 shell 状态、文件上传和流式输出，还需明确协议与生命周期，不能直接接一条 Docker 命令就视为完成。
2. **编排与凭据留在可信服务。** 模型网关、授权决策、长期密钥由 KeeCo 管理；沙箱仅获得当前任务授权的文件与工具能力。Docker socket 仅交给可信环境管理端，禁止挂进工作容器。插件、连接器和 MCP 的权限仍独立检查。
3. **环境绑定到明确的用户、空间和执行范围。** 可考虑同一会话复用，但不能跨用户复用可变工作区；任务启动后固定镜像和策略绑定，撤销权限仍检查。镜像使用受控版本或摘要。
4. **网络默认关闭，按需开放受控出口。** 联网工具通过代理或可信服务执行，策略同时约束路由，避免绕过代理直连；不能直接把平台密钥注入任意生成代码。
5. **生命周期与能力检查先闭环。** 支持取消、超时、异常清理、孤儿环境回收和产物取回；前端获取后端能力，在发送前解释不可用状态。可以借鉴 DeerFlow 的按需创建，但不能让需要沙箱的任务在尚未验证能力时退回宿主。
6. **OpenSandbox 也可以直接作为首个接入后端。** 上述复用现有 Docker runner 是一种增量路线，不是必须的前置步骤。若目标包含持续命令会话、文件操作与完整生命周期，优先直接接入 OpenSandbox 的 Docker 后端，可减少重复开发；环境创建、鉴权、出口策略和版本兼容仍须单独验收。

实现验收应覆盖用户间文件不可见、宿主秘密不可读、网络绕过失败、资源限制、取消后进程退出、产物可取回及沙箱不可用时拒绝执行。所有写入测试必须使用独立测试数据库临时 schema、独立附件目录与 cookie，结束清理。

## 补充：直接接 OpenSandbox 与 Agent Sandbox

直接接入在接口层面可行：OpenSandbox 提供官方 TypeScript SDK `@alibaba-group/opensandbox`，有环境创建、健康检查、流式命令、文件操作和实例销毁。KeeCo 可以增加 `OpenSandboxExecutionTarget`，将命令结果转换成现有执行回执，并将取消传递到实际执行环境。SDK 的 `close()` 释放客户端资源，不能代替 `kill()` 销毁远端实例。[TypeScript SDK](https://github.com/opensandbox-group/OpenSandbox/blob/main/sdks/sandbox/javascript/README.md)

具体接入点是 `ExecutionTarget`、API 启动装配和 `SandboxLaneResolver`；当前 provider 限制必须由真实的 OpenSandbox 能力与运行策略校验替换。需要增加用户/空间/会话与外部沙箱 ID 的归属映射、授权、产物入库、超时回收和服务重启后的清理。外部沙箱 ID 作为协议引用保存，KeeCo 自有记录仍由后端分配 UUID v7。模型网关和密钥继续由 KeeCo 托管。

若“Agent Sandbox”指 `kubernetes-sigs/agent-sandbox`，它属于 Kubernetes SIG Apps，核心是 Sandbox CRD 和控制器，管理有状态 Pod、模板和预热池；底层隔离委托给配置的运行时，例如 gVisor/Kata。它不能仅凭名称被认定为阿里独立开源项目。[项目说明](https://github.com/kubernetes-sigs/agent-sandbox)

两者可以组合：OpenSandbox 当前 Kubernetes 后端已有 `agent-sandbox` workload provider。近期可以 `KeeCo → OpenSandbox → Docker`；以后需要 Kubernetes 时，评估切换为 `KeeCo → OpenSandbox → Agent Sandbox → Pod/安全运行时`，同时重新验证存储、网络和生命周期差异。[OpenSandbox 后端架构](https://github.com/opensandbox-group/OpenSandbox/blob/main/docs/architecture/index.md)

阿里云 AgentRun Sandbox 是另一条托管服务路线，不能与开源 Kubernetes Agent Sandbox 混称；若用户所指是其他仓库，须以具体链接重新核对。[AgentRun AIO 文档](https://help.aliyun.com/zh/agentrun/aio-sandbox-1)

## 本地参考版本

- Codex：`/Users/zhpeng/workspace/opensource/codex`，`57d57df60845f6f59e1c30c71210c8af5246b32d`。
- OpenHands SDK：`/Users/zhpeng/workspace/opensource/software-agent-sdk`，`e00da77d776d5dc5394d7c6ecbbc6be0605c09ee`。
- Dify：`/Users/zhpeng/workspace/opensource/dify`，`a3265f722e0962a0379ee3a8f9c43b3a81c3bb42`。
- DeerFlow：`/Users/zhpeng/workspace/opensource/deer-flow`，源码副本未发现 Git 元数据，版本未固定。

上游 `main` 链接为核对当日内容，后续可能变化；本地快照与上游不同处以上文明确标注为准。
