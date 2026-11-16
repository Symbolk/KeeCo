# 隔离验收

所有入口必须使用独立 SQLite 数据目录或独立测试数据库中的临时 schema、
独立附件目录及 cookie。不得向日常共享库写入测试实体，或覆盖日常品牌、登录与模型配置。
脚本是否满足这些条件以代码为准；先检查参数、默认值和清理逻辑，再执行。

- 本机浏览器授权：构建当前服务端、桌面端及 Web 客户端后运行 `node scripts/acceptance/local-browser-access.mjs`。使用临时宿主、SQLite 与独立 Chromium 配置，自动确认原生菜单并将打开浏览器的操作定向到该配置；覆盖首次授权、持久化与撤销。
- 桌面安装：`desktop-package.mjs`，通用参数见 `apps/desktop/README.md`。
- 设备跨网：`peer-connectivity-network.mjs --help`，仅操作显式授权的隔离测试设备。
- Harness 真实恢复验收使用 `harness-real-model.ts`。选用独立运行的本机推理服务时，
  将 `HARNESS_REAL_LOCAL_CONFIG` 指向仅所有者可读的 JSON 文件，其中包含回环端点
  `baseUrl`、临时 `apiKey`、`modelId`、`contextLength`、`maxOutputTokens` 和
  本轮验收的 `pricing`（`currency`、`inputPer1k`、`outputPer1k`）。脚本在独立测试
  schema 中设置真实网关授权，按 requestId 核对持久计量，并收回临时网关凭据。
- 手机模型与 Office：`mobile-model-setup-real.mjs`；使用 `--office` 时通过
  `KEECO_ACCEPTANCE_OFFICE_MATERIAL` 显式指定本地需求材料文件。
- 四个创作插件的本机模型联调：构建服务端后运行 `node scripts/acceptance/authoring-plugins-local.mjs <private-model-config.json> [plugin...]`，默认检查四个，也可指定单个插件（如 `agent-creator`）。配置文件仅所有者可读，填写已运行的回环推理服务的 `baseUrl`、`apiKey`、`modelId`、`contextLength`、`maxOutputTokens`。脚本在临时个人宿主中从会话选择器加入插件，检查命令、模型与工具回执，保存 Agent 和 Skill 私有草稿，并用两种已归档的优化策略生成候选指令；不执行发布或采用。结束后清理会话、附件和凭据。无需另设宿主数据目录。
- 需要读取特定测试宿主的已连接模型、桌面状态或设备控制套接字时，相关脚本从 `KEECO_ACCEPTANCE_DATA_ROOT` 读取独立测试宿主的绝对路径。请先在该宿主完成连接及模型授权。
- 其他入口按本目录脚本名称定位，核验其隔离参数后使用。存在脚本不代表其场景已验收。

涉及模型行为时必须通过现有授权、网关和计量链路调用真实模型。缺少配置或真实调用失败时
记录阻塞，不静默切换模拟响应；确定性适配器仅证明与模型行为无关的逻辑。

真实环境地址、配置值、运行命令、验收结果、截图及报告只保存在 `.local/` 等 Git 忽略目录。
历史说明原件在本地迁移备份中保留，不再作为公开说明。验收结束清理临时数据和进程，
不得删除日常数据、密钥或历史迁移。
