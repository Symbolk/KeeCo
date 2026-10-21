# 应用下载与桌面更新验收

日期：2026-10-20。实现及测试发布记录；最终测试版为 **0.1.0-beta.4**。已发布完整测试安装包和 Web 下载目录，未发布签名安装包或启用自动更新通道。

## 已通过

- 桌面 TypeScript 编译、客户端 TypeScript 检查、客户端生产构建。
- 9 个宿主/发布相关测试文件，共 58 项：更新状态机、真实 electron-updater 版本比较、签名验证、HTTP Range 差分引擎、元数据生成，以及启动、菜单、窗口安全、构建和既有更新准入回归。
- 4 个客户端测试文件，共 65 项：下载按钮、下载页、个人中心与路由。
- 新增测试的独立 TypeScript 检查、相关 ESLint 检查和差异空白检查。
- 真实差分下载引擎：三个 16 KiB 数据块中仅下载变化的一个块；最终 SHA-512 与完整新文件一致。篡改响应拒绝，旧文件保持原内容。此结果证明差分引擎行为，不是发布安装包的实际节省比例。
- `node scripts/acceptance/desktop-updates.mjs`：真实工作区 Electron/preload/客户端及独立 Chromium 浏览器，使用临时 SQLite、附件、cookie/profile 与独立钥匙串身份。验证「我的 → 下载应用」、无宿主 Web 下载页、桌面左下角发现新版、下载进度、完成后重启按钮和明确点击安装动作。更新 IPC 传输在该隔离进程中模拟，不执行安装器。临时数据、进程和钥匙串项全部清理。

界面验收首轮被新账号的可选模型引导弹窗遮挡；脚本调整为通过界面关闭引导后再点击更新按钮，复验通过，未配置模型或凭据。

证据保留于 `.local/desktop-updates-acceptance/report.json` 以及 `downloads.png`、`web-downloads.png`、`available.png`、`downloaded.png`。前端构建/测试日志分别为 `.local/desktop-updates-client-build.log` 和 `.local/desktop-updates-client-tests.log`。

## 未通过或尚未执行

- 全局 `tsconfig.tools.json` 检查在本次未修改的 `tests/speech-model-enterprise.pg.test.ts` 和 `tests/speech-models.test.ts` 中报告五项类型错误。桌面更新相关文件的独立类型检查通过，不宣称全仓检查通过。
- 本机代码签名身份检查返回 0 个有效身份，未生成 Developer ID/公证通过的 DMG/ZIP，未执行 Windows 签名安装。签名版本安装、自动升级后重新启动及个人数据可读验收仍待具备签名资源后在隔离系统中完成。
- 实现阶段下载目录曾返回 404；测试发布阶段已上线 `downloads.json` 和 Caddy 目录响应配置。签名 feed 和更新 ZIP/blockmap 未上线，自动更新仍禁用。
- 未把开发环境切换为发布快照。`scripts/dev.ts` 仍管理当前工作区的 Electron、后端和 Vite。只发布测试环境，未部署生产。

## 测试发布结果

- 下载入口：`https://testplatform.tlaic.ac.cn/download`；Gitee Release：`https://gitee.com/tlaic-se/KeeCo/releases/tag/v0.1.0-beta.4`。提供 Apple Silicon / Intel 完整 DMG 和 Windows x64 完整 EXE，目录为 `/downloads/desktop/v0.1.0-beta.4/`。
- Web 基于原测试镜像叠加下载相关 15 个前端文件及 API 的固定下载地址 CSP 放行；最终镜像 `keeco:test-desktop-catalog-30884a954012`，服务 release `independent-execution-30884a954012`。没有数据库迁移，没有部署工作区的其他待发布后端功能。
- beta.3 联调发现桌面跨域目录被 `default-src 'self'` 拦截。网络模拟曾掩盖此问题；增加 `--live-catalog` 在任何拦截前读取真实 HTTPS 目录，并在正式安装副本验证。已公开 beta.3 二进制未覆盖，Gitee 正文注明问题；beta.4 修复后再切换目录。
- beta.4 两个 DMG 均经复制安装、独立 SQLite/附件/Cookie/profile/钥匙串首次启动、设置读写、退出后端回收、重启账号和偏好持久化验收。Apple Silicon 原生执行，Intel 包通过 Rosetta；原生 Intel 真机仍待验收。
- 已安装 Apple Silicon beta.4 再次通过真实线上目录读取、CSP/CORS，以及模拟更新状态交互验收。`installedUpdateAccepted` 仍为 `false`，不得把这些结果当作实际原生更新成功。
- 服务器本地文件 SHA-256 与构建文件一致；通过同域名、正常证书验证的 HTTPS 本机入口读取完整文件并比对哈希；公网确认三个直链的大小、附件头和 Range 206。固定 JSON 返回 `no-store` 与公开无凭据 CORS，Gitee 两个附件下载哈希核验通过，Release 中三个直链均匹配。
- 公网只做只读健康、页面和资源哈希检查；浏览器及 API 验收使用两套独立数据库容器、临时 schema 和附件目录，结束已清理数据库、配置、容器和本地临时数据/钥匙串。最终 Web 两个下载入口读取真实 beta.4 目录通过。
- Windows 仅完成 EXE 构建与文件/下载校验，真机安装、DPAPI、重启和卸载待项目负责人完成。因原生平台验收未全完成，保留 beta.2 及 beta.3 的服务器目录和 Gitee Release。
- CSP 的两个定向回归通过；扩展 foundation/dev-ui 共 28 项中 27 项通过，既有数据库不可达用例在 delegation outbox 初始化时报 `ECONNREFUSED 127.0.0.1:1`。不宣称全仓测试通过。

发布证据：`.local/desktop-beta4-web/`（构建、切换、下载校验、公网资源核验、浏览器截图和清理记录）、`.local/desktop-beta4-acceptance/`（真实安装及最终无拦截目录验收）、`.local/desktop-release/0.1.0-beta.4/`（构建输入、完整包、目录元数据、Gitee 校验结果）。桌面包基于提交 `1934d7a4a81993446785c015694b448130a35b72` 加工作区改动，标签仅标记源码基线；具体边界见发布说明。

部署步骤、候选通道、签名要求、发布目录和原子切换顺序见 `apps/desktop/README.md` 与 `deploy/test/README.md`。
