# Web / macOS 实际打包验证（2026-11-02）

## 用户要求与范围

用户原话：“那就把发布清单更新一下，检查现有的 Mac 签名和公证配置，实际打包验证一下 Web 和 macOS。”

使用当前工作区（含未提交改动）。无设计图。本次更新发布清单，核验既有签名和公证配置，构建 Web Docker 镜像与本机 arm64 macOS DMG，并尽可能执行产物完整性及隔离启动验证。记录构建失败及未验证项，不能把构建通过表述为完整业务验收。

不上传发布、不更新下载目录、不清理旧发布物、不切换日常服务、不读取或复制业务凭据、不使用共享业务数据、不调用模拟模型。签名私钥及公证凭据继续留在系统钥匙串；日志不得输出秘密。验收用独立 SQLite/临时数据库、附件目录和 cookie，结束清理。

## 验收标准

- 发布清单更新后 `--verify-source` 通过；构建过程中核对源码是否漂移。
- Web：实际 Docker 构建完成，记录镜像 ID/架构；能做的隔离启动检查及未覆盖边界分别记录。
- macOS：实际 signed DMG 构建完成，Developer ID、严格签名、公证票据与 Gatekeeper 验证通过；挂载 DMG 后安装至临时目录，运行现有隔离安装包验收并清理。
- 不将 arm64 验证扩大为 Intel Mac、Windows 或全部业务/模型能力已验收。

## 进度

- 前序检查：服务端、前端、文档构建通过；打包逻辑测试 15 项通过。
- 前序发现：发布清单落后于工作区；当前 shell 未选择公证配置。
- 本轮确认：本机 arm64，Docker context 为 `colima-super-entry`、Linux aarch64；设置已有文档中的非秘密 `APPLE_KEYCHAIN_PROFILE=keeco-notary` 后本地签名前置检查通过。正在向 Apple 验证该现有 profile。
- 发布清单已更新：`independent-execution-c326b37ceff3`，6086 个源文件；`--verify-source` 通过。
- Apple `notarytool history --keychain-profile keeco-notary` 实际认证成功，已有两条 Accepted 历史记录；未读取或导出秘密。
- Web 正在当前 Docker context 构建 `keeco:packaging-20261102-c326b37ceff3`（本机 Linux arm64），日志 `.local/packaging-verification/2026-11-02/web-build.log`。
- Mac 构建目录 `.local/packaging-verification/2026-11-02/mac-arm64`，沿用源码版本 `0.0.17-beta` 仅作本地验证，不覆盖已发布版本。后端 49165 个文件及 Node 2 个文件实际装包校验通过，进入 Developer ID 签名。
- 并发修改：首轮构建开始后 `packages/execution-plane/src/session-maintenance-evidence.ts` 在 16:03 更新，开发构建已跟随更新。首轮 Mac staging 中对应 JS 与工作区不同，因此首轮产物不能作为最后源码的验收；保留该改动，完成必要故障检查后重新同步清单和构建。初始清单保存在 `.local/packaging-verification/2026-11-02/source-manifest-initial.json`。
- 待完成：Web/Mac 实际构建完成、产物与隔离安装验证、最终清理及结论。

## 第二轮与并发代码阻塞

- 首轮 Web 的 Docker 内校验失败，逐文件摘要比较确认只差 `packages/execution-plane/src/session-maintenance-evidence.ts`；不是漏包，不绕过校验。
- 清单再次同步为 `independent-execution-24326a4e8402`，6086 个源文件；保存在 `source-manifest-final.json`，同步时及后续逐文件检查一致。
- 第二轮 Mac 构建停在服务端 TypeScript 编译：`apps/api/src/local-data-chat.ts:1320` 和 `:1330` 引用 `CapabilityPermissions.withApplicationMaintenanceDependencies` / `assertApplicationMaintenanceDependency`，当前实现没有这两个方法。该文件在并发工作中更新，不替换或绕过授权逻辑。
- 用户确认“我会让修改任务收尾，再通知你”。等待用户通知后才继续最终源码重建，先收尾已启动的首轮 Mac 公证及第二轮 Web 实际构建。
- 首轮 Mac 已组装的 `.app`（尚非从 DMG 安装）通过现有 `desktop-package.mjs` 六项隔离检查：本机所有者 UUID v7/OS钥匙串/SQLite无登录启动、内置前端资源、身份设置及插件目录、个人记忆与亮点读取、退出清理后端、重启保持所有者与偏好。`passed=true`、`cleaned=true`、`keychainCleaned=true`；证据 `.local/packaging-verification/2026-11-02/mac-initial-smoke/report.json`。零模型调用，不代表最新源码、全部业务或 DMG 安装已通过。
- 首轮 Apple 公证提交 ID `d54bbfa4-a9d9-4668-9916-201a37caa16f`，处理中。
- 第二轮 Web 实际 Docker 构建已退出（code 2）：第 26 步源码摘要校验通过，27 步干净服务端编译复现同样两个 TS2551 错误。未生成最终镜像，因此未启动 PostgreSQL/API 隔离容器，Web 冒烟未执行；脚本准备在 `.local/packaging-verification/2026-11-02/web-smoke.mjs`。
- 首轮 Mac 产物校验器检查 Node 24.18.0、SQLite WAL/备份恢复、后端入口、379 份迁移、生产依赖、前端和配置模板通过；公证尚未完成，未配置的自动更新/独立签名清单/host-support 检查如实为 blocked，不冒充通过。日志 `mac-initial-package-verification.log`。
- 当前结论：发布清单同步及 Mac 既有签名/公证身份认证已完成；最新代码因正在修改的权限接口无法完成 Web/Mac 构建。等待用户通知修改收尾后重建，不回退并发改动。不上传发布物、不切换日常服务。
- 续接：先读本记录；检查 `mac-build.log` 及上述 notarytool 提交状态。首轮 mac 打包进程仍在等待 Apple（exec session 22730），最新 Web/Mac 构建进程均已失败退出。尚未生成或挂载 DMG，尚未做 DMG 安装验证；首轮 `.app` 验收数据已清理。
