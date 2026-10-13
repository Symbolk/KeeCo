# 首页智能体发送失败修复

## 排查证据

- 用户报告地址：`https://platform.tlaic.ac.cn/desktop`，首页选择「Agent 行业发展报告」后显示通用发送失败。
- 线上只读检查：`/health/ready` 返回 `ready: true`，发布标识为 `independent-execution-1e750eab5d07`；未在生产创建测试会话。
- 首页仍调用已退出当前 API 注册的 `/api/self/v1/collaboration-runtime-channel`，边缘日志持续记录该路径 502 / EOF，导致“未连接”提示。统一会话实际使用 HTTP/SSE。
- 浏览器个人默认模型保留迁移前的目录 ID；只读迁移映射确认该 ID 已有新的权威 ID。未修改用户偏好或模型目录。
- 所选智能体的已安装发布包含图执行配置。`ExecutionBindingAuthority` 明确拒绝图智能体的全局模型覆盖（`model_not_authorized`）。首页此前无条件附带非 auto 的默认模型，而 `SessionComposerAdapter` 已正确在单智能体发送时省略模型覆盖。
- `SessionService` 将预检拒绝包装为 `model_admission_refused`，具体原因放在 `error.message`；前端只检查外层 code，导致已有模型错误文案无法生效。
- 未重放用户的生产请求，未取得截图当次响应包；上述冲突通过当前代码、已发布智能体结构和浏览器模型选择交叉确认。

## 修复范围

1. 首页单智能体发送遵循其已发布模型配置，保留审批模式；普通助手和多智能体协调请求继续使用用户选择的模型。
2. 发送错误解释器识别预检包装中的已知拒绝原因，未知诊断仍不直接展示。
3. 系统概览每 30 秒检查 `/health/ready`，显示“服务可用 / 检查中 / 服务暂不可用”，不再创建旧协作 WebSocket。最近一次检查失败会覆盖缓存的成功状态；未登录时不发起检查。

## 验证

- 三个前端测试文件共 54 项通过，包含零/单/多智能体提交、预检错误包装、旧通道不再打开、检查失败覆盖旧缓存、未登录不探测。
- 前端 TypeScript 类型检查通过。
- 六个变更前端文件的 ESLint 通过。
- `npm run build:client` 通过（第三方 Lottie eval 和产物体积提示，无构建错误）。
- 普通助手的历史模型偏好迁移不属于此补丁。

## 线上发布（用户明确批准后）

- 2026-10-12 11:37（Asia/Shanghai）完成发布。
- 基于发布时最新的 `keeco:plan-progress-20261012` 构建，只覆盖上述三个前端实现文件；发布清单核对 3077 个源文件中恰好三个变化，未携带工作区其他改动。
- 新镜像：`keeco:desktop-agent-fix-20261012`；发布标识：`independent-execution-722efe6681ff`。
- 新镜像在独立 Docker 测试网络和 PostgreSQL 中通过 Creator 自动优化、正式发布后执行、提问续行验收，共 32 次确定性协议替身调用；临时 schema、附件、测试容器和网络已清理。
- 等待线上请求排空后切换；此前超时尝试均恢复旧入口，未强行终止模型请求或修改额度账本。发布脚本保留旧镜像恢复和入口恢复逻辑。
- 公开 `/health/ready` 与容器均健康；以浏览器 HTML Accept 读取 `/desktop` 成功，首页入口和 DesktopHome JS 的 SHA-256 与新镜像清单一致。首页产物包含新就绪检查及“服务可用”文案。
- 未认证的会话读取接口仍返回 401。生产未创建测试会话；最终验证为公开只读请求与发布产物核对，不代表在生产重发了截图原请求。
- 发布脚本：`scripts/maintenance/2026-10-12-deploy-desktop-agent-fix.sh`；构建、隔离验证和资源哈希证据：`.local/desktop-agent-fix-20261012/`。
