# 原生会话续聊与 Cordis 收口验收

日期：2026-10-21。范围：当前 macOS 工作区、personal-local；不代表 Windows/Linux 或在线 Web 已验收。

## 实现

- 目录发现、原生历史、来源映射由 `keeco-native-agent-catalog` Cordis 插件拥有。API 消费插件端口，卸载关闭其协议客户端、等待在途操作并拒绝旧端口的新操作。
- Codex、ZCode 目录使用原生 App Server。WorkBuddy 和 Claude Code 的元数据列表读取为显式兼容名单，默认不启用；原生协议失败不静默回退。
- 原项目、会话沿用 KeeCo 既有数据所有者与 UUID v7。续聊通过后端账号所有的会话映射解析原生引用，前端不能传入任意路径或原生 ID。
- 原生续聊沿用现有 Run/Call、目录授权、文件执行和持久审批。原目录需要单独授权，每次写入展示准确的前后内容；等待、拒绝、撤销和取消均不得落盘。目录和基线在审批后再次校验。
- WorkBuddy 使用原生 ACP `session/load` / `session/prompt`。原应用 broker 启动它自己的已认证运行时，KeeCo 不读取私有令牌。
- Codex 使用 App Server `thread/resume` / `turn/start`，保留原线程上下文和模型。KeeCo 文件端口通过正式 MCP 提供；仅对此次调用拥有的 `read_file`、`write_file` 设置原生工具路由，写入仍等待 KeeCo 审批。配置依据为[官方 MCP 工具配置](https://developers.openai.com/codex/config-reference/)，不是全局自动批准。
- 自有原生进程对项目保持 OS 级只读。Codex 仅允许同安装包内的 Code Mode 辅助程序继承隔离，不允许 Shell 或其他程序；安装包以外的 CLI 辅助宿主尚未验证，会明确拒绝。
- 原生线程忙碌、目录改变、授权失效均拒绝执行；不接管或终止原应用已有进程。原生工具自身的模型网络不经过 KeeCo 模型网关，不能宣称完整 DLP 覆盖。
- Codex 原生历史会排除当前 KeeCo 任务已经接收的原生 turn，避免同一回复同时出现在原生历史和 KeeCo 时间线。

## 真实执行证据

全部通过本机已安装工具、已有登录和原生模型运行，无模拟模型；每个场景使用独立 KeeCo SQLite、附件和 cookie。KeeCo 协调模型调用计数为零。

WorkBuddy：加载本机既有会话、授权其原项目、创建文件后读取并修改；两次写入分别通过 KeeCo 审批。拒绝写入、待批时取消、待批时撤销目录授权均通过，文件保持未创建。证据：`.local/external-agent-setup-live/tasks-workbuddy-{approve,reject-write,cancel-write,revoke-write}.json`。

Codex：通过原生协议建立真实验收会话记住随机口令，关闭原生持有进程后，在 KeeCo 导入同一会话并续聊。口令未重放到任务提示，回复仍能记住；创建、读取、修改均由真实 MCP 回执与磁盘内容验证，两次写入分别审批。拒绝写入、待批时取消任务、待批时撤销目录授权均已通过，目标文件保持未创建，失效审批不能补批。证据：`.local/external-agent-setup-live/tasks-codex-{approve,reject-write,cancel-write,revoke-write}.json`；负向场景汇总 `codex-native-resume.json` 为 `passed=true`，各场景 `cleaned=true`。

测试文件在结束时删除；Codex 自有验收线程经正式协议归档。WorkBuddy 原有会话中保留实际验收对话。未改写用户原有项目文件、模型配置或登录，不向日常 KeeCo 数据库写入测试实体。旧验收宿主关闭超时留下的两个隔离目录已按其唯一验收会话核验归属、确认无存活进程后清理，记录 `.local/native-resume-cleanup.json`；之后清理跳过原生账号探测，不登出用户原账号。

## 尚未完成的提供方

ZCode 的项目/会话目录使用原生协议，但当前验证过的接口尚不能把原桌面登录交给任务执行；原生续聊继续禁用，不能以读取列表代表任务接通。Claude Code 目前为显式元数据列表兼容，原生旧会话续聊未接通。OpenCode 本机未安装，不能声称实测通过。

## 回归与运行

专项后端 88 项（包含 12 项登录配置回归）、前端 144 项通过，服务端构建、前端类型检查与改动范围 ESLint 通过。OS 隔离测试验证辅助进程继承项目禁止写入，同时无法执行 Shell。共享页面隔离验收通过，原生项目/会话进入现有列表，来源标记、原生历史、同一会话内目录授权及撤销均通过，无独立弹窗。桌面和窄屏均无水平溢出。报告 `.local/external-agent-library/report.json` 为 `passed=true`、`cleaned=true`，此界面验收本身没有模型调用。

日常 4310 后端 cwd 为当前工作区，使用 `~/.keeco-dev/config.yaml`；5173 来自当前 `src/client`。8080 返回 Vite 当前页面和带“授权原项目目录”的共享组件，健康检查为 SQLite ready。未切换发布快照。
