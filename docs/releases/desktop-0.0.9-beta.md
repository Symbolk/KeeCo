# KeeCo 桌面测试版 0.0.9-beta

发布日期：2026-10-23（北京时间）。源码提交：3792a7a6778eb7c6ecc5d7455b1e5c0770c7227c，test 分支已推送。
三个架构使用相同的已提交源码与锁文件，包内前端、后端和宿主逐文件比对通过。
本版包含当前工作区原生智能体、日程与项目导航开发改动；下载应用增加 Android/iOS 扫码入口，均显示“准备中”，不提供未验收移动安装包。

## 下载与安装

- [macOS Apple 芯片](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.9-beta/KeeCo-0.0.9-beta-mac-arm64.dmg)
- [macOS Intel 芯片](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.9-beta/KeeCo-0.0.9-beta-mac-x64.dmg)
- [Windows x64](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.9-beta/KeeCo-0.0.9-beta-win-x64.exe)
- [SHA-256 校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.9-beta/SHA256SUMS.txt)
- [实际验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.9-beta/ACCEPTANCE.json)

均为完整安装包。退出 KeeCo 后，macOS 打开 DMG，将 KeeCo.app 复制到应用程序目录并替换旧版；Windows 运行 EXE，按向导安装。保留个人数据、钥匙串及已有配置。首次个人本地使用无需注册登录。

## 验收与已知限制

- Apple 芯片：从 DMG 复制安装到隔离目录，默认账号、内置资源、设置、插件目录、退出清理及重启持久化通过。
- Intel 包：相同隔离安装测试在 Apple Silicon/Rosetta 下通过，原生 Intel 真机待验收。
- Windows：完整 EXE、架构、包内文件与压缩载荷校验通过；Windows 真机安装、DPAPI、退出重启与卸载待验收。
- 242 项针对性桌面/授权/创建/工作流等回归、6 项下载页测试及前后端构建通过，未运行全量产品测试。
- 额外的 local-authoring-plugin-sandbox 集成测试长时间未完成，已停止自有进程并清理隔离数据，结果不算通过。真实模型、第三方登录、日历权限、会议录音和企业资源全流程均不由本次安装冒烟代替。
- 两个 macOS 包的真实宿主、preload、原生菜单和更新界面隔离测试通过；部分更新版本与传输为模拟，未执行更新安装器。
- 所有安装验收使用独立 SQLite、附件、cookie、浏览器目录和钥匙串身份，并清理。
- macOS 为 ad-hoc 签名，未获 Developer ID 签名或 Apple 公证；Windows 无发行签名。系统可能提示未知开发者，核实来源及校验和后按系统指引安装。
- 仅提供新版通知与手动完整安装，未启用签名增量或自动安装。历史 0.1.0-beta.N 在 SemVer 中高于本版，需手动安装，不允许自动降级。

## 移动端

[Android 发布页](https://testplatform.tlaic.ac.cn/downloads/mobile/android/) 与 [iOS 发布页](https://testplatform.tlaic.ac.cn/downloads/mobile/ios/) 均为准备中。二维码已通过解码验证，后续正式发布沿用同一入口。

Windows、原生 Intel 及额外创建集成验收未完成，旧版公开下载目录保留。只发布测试服务器，不变更 Gitee Release，不合并生产分支。

## 发布核验

完整 EXE/DMG 已在测试服务器暂存区逐文件核验 SHA-256，再原子发布到版本目录；7 个公开文件通过服务器完整 HTTPS 下载哈希核验，三个安装包从客户端验证 200、Content-Disposition 和 206 Range，缺失文件返回 404。beta 下载目录已原子指向本版；安装后的隔离客户端验证三个链接均为 0.0.9-beta。

在线 Web 基于原服务器版本 test-1262ff4e331f，仅更新下载页的三个源码文件；对应镜像 keeco:downloads-0-0-9-beta，运行 release 为 independent-execution-53319c9a1c99。数据库迁移与后端源码不变。本地日常环境保持当前工作区和 test 分支。

发布证据保存于本地 .local/desktop-release/0.0.9-beta；不把含本地路径的 publication-plan.json 或私有运行日志上传公共目录。

上线复查发现静态资源预加载突发触发受信宿主 32 个并发连接交接上限，部分请求返回空 503。测试边缘配置新增独立 GET/HEAD /assets/* 连接池，上限 8、keepalive 4 秒，API/WebSocket 继续使用原路由，宿主准入上限未放宽。Caddy validate/reload 成功后，三个连续与三个并发的独立未登录浏览器上下文均通过，未出现 HTTP 5xx；下载链接全部指向 0.0.9-beta。
