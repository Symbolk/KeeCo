# 项目 Coding 与统一运行时测试环境部署

2026-10-10，Asia/Shanghai。用户授权提交相关代码、部署远端测试环境，然后启动本地。

## 发布身份

- `7d83aeaf`：个人项目、资料与文件、Docker 编码工作区、Git、统一会话运行时以及当时相关智能体改动。
- `d45628b9`：补齐干净构建所需的 TypeScript 项目引用；沙箱验收支持指定镜像。两个提交均已推送到 `origin/test`。
- 实际部署源码固定为 `d45628b9`。镜像构建后继续发生的并行修改留在当前工作区，不进入本次远端镜像。
- API 镜像：`keeco:test-d45628b9`，ID `sha256:c7d6ff67480bd97a4a40957218efee168374c7543a08a81b9970211991580b0d`。
- 项目运行时：`keeco-project-runtime:test-d45628b9`，ID `sha256:94598a9428077c88a7284e918f7bf0e09e3013ff5e19d7166029ef52b5e1fc5d`。与首轮构建的 `test-7d83aeaf` 为同一镜像，Dockerfile 未变。
- 发布标识：`independent-execution-2d0a51b8e22a`。
- 源码 SHA-256：`2d0a51b8e22a5021a02c4e363c0b1caa3805630e697bc5cc3ce179c3349b3440`。本地 Git 快照、远端源码和最终镜像一致，制品清单包含 4,132 项。

首轮干净镜像构建发现执行层缺少对 credentials 的 TypeScript 项目引用，本地已有 dist 掩盖了问题。补齐引用后，从干净容器完成服务端和前端构建；依赖裁剪后再次验证源码摘要，未改写锁文件。

## 环境与数据

远端继续使用既有 Compose 项目和 HTTPS 入口，配置固定镜像、Docker socket 组 988 和专用项目工作区。只有受信 API 挂载 Docker socket；项目命令容器不挂载 socket、配置或附件，只能访问自身项目目录，并保持网络关闭、只读根目录及资源限制。

本次暂停本地 LaunchAgent 和远端 API 后，在服务器上备份共享 schema、私有配置、Compose 环境文件、Caddy 配置和附件目录：

`/mnt/user/zhoupeng/keeco-test/backups/test-d45628b9-20261010/`

数据库归档 36,691,496 字节，SHA-256 为 `cc6f09b3b42e65c0f4522e0e52fef6eea9f32a69536693dffb6363e46b50959d`；归档目录及完整解码验证通过，未声称做过恢复演练。

在新镜像中执行标准 `db migrate`，独占接纳锁成功，结果为 `applied: []`：切换时共享数据库已经包含截至 `0226_agent_a2a_disabled.sql` 的所需迁移，本轮没有重复执行迁移。未改写历史迁移或跳过兼容性守卫。

先启动并验证远端 API，再启动本地 `scripts/dev.ts`。远端 authority 为 `keeco-api-test`，本地为 `keeco-api-local`，两端同时在线；没有将本地切到发布目录。私有配置与备份未提交。

## 验证结果

- 本轮项目、原生工具、连接器、调试快照相关后端 13 个文件、118 项测试通过；数据库测试使用独立临时 schema。
- 前端项目页、发布流程及工作台合计 54 通过、14 失败；失败来自工作台测试。此前 Hook 崩溃已修复，但本次不是全仓测试全部通过，其他并行研发能力也不因此视为完整验收。
- 新 API 镜像在远端运行真实沙箱验收通过：子进程、文件和网络隔离、Git、超时、取消、后台及遗留容器回收、镜像不可用拒绝。使用独立临时目录和合成文件，无数据库或外部供应商调用。临时目录与项目容器已清理。
- `https://testplatform.tlaic.ac.cn/health/ready` 返回 200、database ready、上述发布标识；容器 healthy。主页与构建 JS `/assets/index-DMNCLbt6.js` 均返回 200，页面不含 Vite 开发客户端。
- 本地 `http://127.0.0.1:8080/health/ready` 与主页均返回 200；源码包含 `/@vite/client`。API 与 dev supervisor 的 cwd 为当前 KeeCo 仓库，Vite cwd 为本仓库 `src/client`，自动编译报告 0 errors。本地 health 的 release 字段来自仓库既有 manifest，不作为未提交代码的发布身份；实际运行来源由 cwd、编译和开发页面共同核验。
- 两端未登录访问 `/api/v1/projects` 均返回 401。没有向日常共享库创建验收账号、项目、会话或模型配置。

项目命令仍默认禁网；依赖需预装或已存在于项目内。此次完成测试环境部署与本地恢复，不等于智能体研发方案所有能力已经通过端到端验收。
