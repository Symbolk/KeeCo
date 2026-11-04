# KeeCo 0.1.0-beta.4 桌面测试版

本版从当前工作区源码重新构建，新增“我的 → 下载应用”、版本列表与完整安装包下载入口，并包含桌面更新状态、增量下载与重启安装的代码。同时修复了桌面本地页面被安全策略阻止读取公开版本目录的问题，并使用无网络拦截的真实 HTTPS 目录验证。测试包尚无发行签名，因此自动更新通道未启用，使用手动下载安装。内置 Electron、官方 Node 24、前端、后端和 SQLite；不需要另外安装 Node、PostgreSQL 或 Redis。首次启动直接创建本机 `default` 账号，无需注册。安装包不包含个人数据库、模型 Key 或企业设备凭据。

## 选择安装包

| 系统                                     | 文件                                                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| macOS 14 及以上，Apple Silicon（M 系列） | [下载完整 DMG（Apple Silicon）](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.4/KeeCo-0.1.0-beta.4-mac-arm64.dmg) |
| macOS 14 及以上，Intel                   | [下载完整 DMG（Intel）](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.4/KeeCo-0.1.0-beta.4-mac-x64.dmg)           |
| Windows 11，Intel/AMD 64 位              | [下载完整 EXE（Windows x64）](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.4/KeeCo-0.1.0-beta.4-win-x64.exe)     |

上表链接由测试服务器提供完整安装包，点击下载即可，无需合并。[浏览全部文件](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.4/) · [SHA-256 校验值](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.4/SHA256SUMS.txt)。三个平台的完整安装包均在此目录提供。

本版不提供分卷。Windows 真机验收仍待完成，保留 beta.2 的服务器下载目录和 Gitee Release；beta.3 保留为发布验证记录，其目录读取问题由本版修复，不再作为推荐测试版本。

## 安装与首次使用

macOS：打开 DMG，将 KeeCo 拖入 Applications，再从 Applications 启动。本测试版只有 ad-hoc 完整性签名，尚未取得 Apple Developer ID 签名与公证。确认下载来源和 SHA-256 后，如系统阻止启动，可按系统设置 → 隐私与安全性中的提示允许该应用；不需要关闭全局 Gatekeeper。钥匙串提示只应出现在启动你刚安装的 KeeCo 时；若无法确认来源，取消。

Windows：运行 EXE，按向导选择仅当前用户安装及安装目录。本测试版没有 Authenticode 签名，系统可能提示无法识别的发布者。请先核对来源与校验值；不要关闭杀毒或全局安全保护。安装运行的 Windows 真机验收由项目负责人执行，当前不宣称已经通过。

启动后可以直接查看设置、管理本地资源。模型调用需要在设置中配置自己的供应商，或由用户主动连接 `https://testplatform.tlaic.ac.cn` 并完成企业设备授权。加入企业不会上传全部个人数据或覆盖个人配置。测试包不会自动使用开发者账号或云端数据库。

默认数据在用户目录的 `.keeco` 中。卸载 Windows 应用不会自动删除个人数据。更新前应退出 KeeCo，并备份数据目录；本测试包的自动更新通道未启用，请从“我的 → 下载应用”手动下载新版本。备份密文能否恢复还取决于原系统钥匙串，跨机器复制目录不等于完成凭据迁移。

## Windows 隔离验收

使用单独的 Windows 测试用户或测试虚拟机，先安装到临时测试目录。首次启动前不要点击默认快捷方式；在 PowerShell 中使用下列独立路径（将 EXE 路径替换为实际安装位置）：

```powershell
$testRoot = Join-Path $env:TEMP ('keeco-acceptance-' + [IO.Path]::GetRandomFileName())
New-Item -ItemType Directory -Path $testRoot | Out-Null
& 'C:\实际安装目录\KeeCo.exe' "--user-data-dir=$testRoot\browser" --data-root "$testRoot\data" --no-tray --acceptance
```

验收：无需登录进入个人使用；打开设置；修改决策偏好；退出应用后重新用同一命令启动，确认账号 ID 和偏好不变；检查进程退出后随包后端也退出。需要模型验证时主动配置测试模型或授权临时测试设备，完成后撤销该临时设备。最后退出应用、卸载测试安装，并删除仅本次创建的 `$testRoot`；不要删除日常 `.keeco`。

## 已知问题与验收边界

- Apple Silicon 版已从 DMG 复制安装并完成隔离首次启动、钥匙串、SQLite、前端资源、设置读写、退出回收和重启持久化验收；Intel 版通过同一流程的 Rosetta 验收，尚未验证原生 Intel 机器。
- Windows 真机安装、DPAPI、重启和卸载验收待项目负责人完成；交叉构建及文件校验不等同于这些验收。
- macOS 尚无 Developer ID 签名与公证；未签名版本升级可能再次触发钥匙串权限提示。不得删除旧钥匙串项来跳过提示，否则可能无法解密已有凭据。
- 自动更新代码已实现并通过协议、签名校验、状态流转与真实差分引擎测试（48 KiB 中传输变化的 16 KiB），但本版没有发行签名与公证，自动更新通道未启用；尚未完成跨版本原生更新安装验收。不能将模拟交互或差分算法测试视作原生更新验收。
- 没有预置模型凭据；未配置模型时不能完成真实模型任务。本轮安装包验收不替代真实模型、全部插件或企业授权的完整业务验收。
- 浏览器自动化、容器、Python 和其他外部工具依赖实际机器能力，未将浏览器引擎、Docker 或 Python 打入安装包。
- 前端构建仍有既有的大分包提示；本版不作长时间负载或性能认证。

反馈请附系统与芯片架构、版本、操作步骤和错误截图。发送日志前检查并移除个人内容与凭据；不要上传完整个人数据库或钥匙串文件。

## 发布来源与 Web 验收

桌面包基于 test 分支 `1934d7a4a81993446785c015694b448130a35b72` 及当前工作区未提交改动构建；该 Git 标签仅标记基线，不能单独重现完整安装包。打包输入清单和构建摘要保存在本次发布的本地证据中。Web 仅将下载相关的 15 个前端文件和固定下载地址的安全策略改动叠加到当前测试站版本，未发布其他待开发功能。仅部署测试环境，不部署生产。

Web 下载页已经过独立数据库实例和临时 schema 验收；桌面 Apple 芯片版与 Intel 包（Rosetta）均从 DMG 复制安装后使用独立数据目录、Cookie 和钥匙串完成首次启动、设置读写、退出回收及重启持久化验收。测试数据已清理。Windows 原生安装、DPAPI、重启与卸载仍待项目负责人验收。

浏览器安全策略回归的两个定向测试通过。扩展运行 foundation/dev-ui 共 28 项中 27 项通过，1 项既有数据库不可达测试在 delegation outbox 初始化阶段报 ECONNREFUSED（127.0.0.1:1）；本轮不宣称全库测试通过。
