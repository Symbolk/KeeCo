# OCI/Docker 智能体后端退役检查

用户于 2026-10-24 明确要求删除 OCI/Docker 智能体相关后端接口与遗留逻辑，并保留通用沙箱能力。

## 退役范围

- 删除 OCI Studio 状态投影服务和接口。
- 删除智能体运行包草稿读取、保存、验证、编译与镜像文件查询接口。
- 删除镜像仓库、本机 Docker daemon、Docker archive 的镜像导入／检查接口与专用服务。
- 删除 `agent-center/sandbox-packages/install` 残留占位接口。
- 删除 OCI 来源适配器、镜像验证构建指令、运行包草稿摘要绑定及专用资源注入校验。
- 从内存、PostgreSQL、SQLite 存储端口删除运行包草稿的读写方法。
- 删除客户端 API、Hook、缓存键、镜像编辑组件、无人使用的清单编辑器、样式与已停用的验收脚本场景。
- 新建构建请求只接受已注册的 native、git、template 来源。历史 OCI 待执行任务在恢复时失败，不调用构建沙箱。

退役接口（13 个）由 `tests/api-agent-construction.test.ts` 检查路由未注册，并通过真实隔离 PostgreSQL API 装配验证；3 种 OCI acquisition 的直接请求在持久化／调度前被拒绝。

## 保留边界

- 保留通用隔离执行器、OpenSandbox 适配器、Docker 目标能力协商、原生／Git 构建、运行包清单契约及 Docker Compose／Kubernetes 编译器。
- `OCI` 仍是通用容器镜像格式；不可变镜像引用、摘要及供应链验证不因智能体产品入口退役而删除。
- 不删除历史迁移、业务记录或不可变证据。历史构建来源和制品 codec 仅用于读取历史，OCI 不再有可执行适配器。SQLite 历史运行包草稿保留为 opaque snapshot map，无业务读写方法；防止下一次无关保存丢弃历史数据。
- 原生产内置镜像基线移到 `tests/fixtures/legacy-package-manifests.ts`，只供通用清单、安装配置与历史契约测试使用。
- 沙箱回归发现便携哈希依赖未在 OS 沙箱只读目录中声明，补齐 `@keeco/contracts` 与其 `@noble/hashes` 依赖的精确包目录；网络、写入和宿主隔离约束不变。

## 验证记录

最终回归完成：

- 后端 13 个测试文件：106 项通过，1 项跳过。设置 `KEECO_TEST_PROJECT_RUNTIME=1` 执行项目运行时测试；跳过项是额外需要 `KEECO_TEST_NPM_REGISTRY=1` 的外部 npm registry 联网测试。
- 前端 6 个测试文件：45 项通过。
- `npm run build:server`、`npm run typecheck -w @keeco/client`、修改文件的 ESLint、`git diff --check`、`node scripts/check-api-coverage.mjs` 均通过。API 账本保留全仓既有的发现／验收告警，本次未将其改写为已验收。
- 覆盖 13 个旧接口未注册／HTTP 404，三种 OCI acquisition 请求拒绝且无构建写入，5 个历史运行阶段恢复时永久失败且构建沙箱零调用。
- 通用回归覆盖原生／Git 构建、清单编译、真实 OS 隔离执行、审批与取消、项目文件和 npm 沙箱；隔离 SQLite 完整流程覆盖沙箱智能体创建、测试、发布、优化与重启恢复。
- OpenSandbox 部分验证适配契约；Docker Compose／Kubernetes 部分验证编译输出，未宣称执行了真实 Docker daemon 或 Kubernetes 部署。

最终验收的数据库写入使用独立测试数据库的临时 schema 或临时 SQLite 目录，结束后清理；未修改日常运行配置或业务数据。原生构建回归夹具同时更新为现行禁止个人／团队上下文切换的契约。

证据日志保存在 `.local/oci-agent-retirement-verification/`，包含后端／前端测试、构建、类型检查、lint 与接口账本检查输出。
