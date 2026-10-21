# 桌面智能体连接配置验收

后续同日更新：本机配置复用、无需默认模型的直接委托、已有项目目录授权及分项验收结果见 [当前验收记录](2026-10-20-external-agent-native-configuration.md)。下文保留前一阶段的验收事实。

日期：2026-10-20。优先完成 Codex；OpenCode 延续 ACP 接入；ZCode、WorkBuddy 进入发现与接口验证阶段。

后续状态更新：同日已完成 ZCode 与 WorkBuddy 的实际任务适配及本机已安装程序完整会话链路测试，见 [任务执行验收](./2026-10-20-desktop-agent-task-execution.md)。下文“待接入”及 WorkBuddy 启动失败描述保留为本阶段的历史结果，不代表当前状态。

## 用户入口

- 设置 → 本地智能体：安装检测、登录／API Key、服务地址、模型、检查连接、注销／移除密钥。
- Codex 支持官方 ChatGPT 授权和 Responses 兼容服务；官方登录凭据由独立 profile 与操作系统密钥库管理。
- Claude Code 支持官方订阅授权、授权码提交和 Messages 兼容服务。用户暂无可用连接，本轮不宣称远端任务通过。
- OpenCode 支持 Chat Completions 服务配置。后端派生专用 provider 和精确网络 origin，无需编辑配置文件。尚未接入其各提供方 OAuth 流程。
- 首页与会话共享模型恢复弹窗；缺少默认模型时可直接配置，保留草稿并刷新模型状态。首页的外部执行者作为 `externalAgent` 交接，不充当原生智能体实体 ID。
- 外部委托仍需要 KeeCo 会话编排模型及对应能力授权；安装、连接配置、授权是不同条件。

## 安全与重启

密钥加密保存在本地数据库，以权威账号与提供方绑定认证附加数据，不返回给浏览器，不写普通配置文件。改变地址须重新提供密钥；移除密钥后禁止静默退回其他登录。运行配置在新任务开始时解析，已开始任务保留其绑定。

发现并修复配置域迁移在第二次初始化时误报旧版本的问题；保留已有配置的再次初始化已纳入回归。未删除日常数据库或重建用户身份。

OpenCode 内部 HTTP 的 `NO_PROXY` 例外由全部 loopback 主机收紧到具体内部端口。本地模型服务仍经过受信出口代理的精确 origin 校验，其他端口、监听和目录访问继续拒绝。

ZCode、WorkBuddy 的安装目录扫描不执行候选程序、不读取私有配置。目录明确标记“待接入验证”，不进入可执行提供方枚举，伪造会话执行请求也被拒绝。本机 ZCode 3.15.3 随附 CLI 0.16.9 的公开帮助提供 `app-server`；未据此宣称 A2A／ACP 兼容。本机 WorkBuddy 5.8.3 随附命令行入口在空临时 HOME 中直接启动报缺失模块，不能据此作为独立运行接口开放。后续仍须验证正式协议、认证、审批、取消与恢复。

## 实际程序链路

隔离宿主使用独立临时 SQLite、附件目录、cookie、profile 和随机主密钥；没有导入日常凭据或业务数据。

1. 本机已安装 Codex → 官方 App Server → 本机 Responses 模拟服务：通过公开连接配置 API、原生会话编排、能力授权及单次审批，返回 `KEECO_CODEX_OK`。共享 Run 为 succeeded，工具回执为 completed。
2. 官方 OpenCode 1.19.3 macOS arm64 → ACP v1 → 本机 Chat Completions 模拟服务：相同配置、授权与会话链路返回 `KEECO_OPENCODE_OK`，共享 Run 与外部回执成功。

OpenCode 仅为临时验收下载，归档 SHA-256 为 `c2d0fecd27acf6e08be02c1f5d384614d07495587766bcc4a6bff3971749bb64`，与官方发布元数据一致。没有安装为用户日常程序。

两次测试均使用确定性模拟模型，包括 KeeCo 编排模型；真实的是外部程序、传输、配置、审批、运行账本与结果回传。**不计作真实远端账号、模型推理质量、额度或费用验收。**

证据位于 `.local/external-agent-setup-live/` 的 `codex-installed-wire.json`、`codex-tasks.json`、`opencode-installed-wire.json`、`opencode-tasks.json` 和清理报告 `report.json`。结束通过宿主注销、关闭、删除临时数据；报告需核对 `cleaned=true`。不保留测试密钥作为日常配置。

OpenCode 验收宿主中未登录的 Codex 注销接口返回 409，页面检查已明确其为 signed-out；该宿主没有启动过 Codex 登录。脚本随后补充未登录时跳过注销、有登录但注销失败时保留目录并报告清理失败的处理。再次使用最新宿主完成 Codex 全链路与清理，API Key 移除成功，未登录 Claude 无需注销。

## 检查结果

- 智能体配置／发现／三个运行适配及 OpenCode 隔离：77 项通过。
- 重启修复后的配置与 stdio 网络隔离回归：27 项通过，包含上述部分重复用例。
- 首页与配置表单：50 项通过。此前模型恢复、会话输入等回归 172 项通过，不与此处简单累加。
- 服务端构建、客户端及工具 TypeScript、定向 ESLint、改动空白检查通过。
- 隔离页面核验：OpenCode 服务表单、密钥不回显、ZCode／WorkBuddy 待接入状态、首页模型恢复布局。
- 日常 8080 返回 200，`/health/ready` 返回 SQLite ready；4310 服务工作目录为当前 KeeCo 工作区，页面保留 Vite 开发入口。

未宣称已完成 ZCode／WorkBuddy 执行、多平台真实安装、云端外部智能体、外部长期记忆同步或任意运行时的全面防护。
