# KeeCo 桌面测试版 0.1.0-beta.6

## 本次变更

- 桌面端移除“下载应用”入口，旧下载路由进入“设置 → 关于”；Web 保留平台下载卡片。
- KeeCo 原生应用菜单增加“检查更新…”，显示检查结果，发现新版可点击下载。
- 未配置自动安装通道的测试包也会在启动及每 30 分钟检查公开安装目录。发现更高版本后，左下角显示“下载更新”，由宿主匹配当前系统和芯片架构，在系统浏览器中打开对应安装包。
- 不把云端网页部署当作桌面版本升级；只有已发布更高版本的桌面安装包才触发提示。

## 下载与安装

- [macOS Apple 芯片](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.6/KeeCo-0.1.0-beta.6-mac-arm64.dmg)
- [macOS Intel 芯片](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.6/KeeCo-0.1.0-beta.6-mac-x64.dmg)
- [Windows x64](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.6/KeeCo-0.1.0-beta.6-win-x64.exe)
- [SHA-256 校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.6/SHA256SUMS.txt)
- [实际验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.1.0-beta.6/ACCEPTANCE.json)

退出正在运行的 KeeCo 后覆盖安装。不要删除个人数据目录。
beta.4 / beta.5 内未包含这次修复，需要先手动安装一次 beta.6；
旧客户端无法通过云端网页部署获得新版桌面检查逻辑。

macOS 安装包仍为 ad-hoc 签名，尚无 Developer ID 和 Apple 公证。
确认下载来源及校验和后，可按 macOS“系统设置 → 隐私与安全 → 仍要打开”
为本次安装放行。重新安装或更新后可能再次要求确认。
Windows 安装包仍无发行签名。

## 更新方式与验收边界

本测试版提供版本通知和完整安装包下载，下载完成后需手动安装。
不会自动执行安装器，不声称已经实现本版本的静默安装或增量安装。
签名更新通道仍保留独立的签名、校验和安装验收要求。

安装、重启、菜单及通知验收使用独立 SQLite、附件目录、Cookie、
浏览器用户目录和钥匙串条目，结束后清理。旧版本号用于更新通知测试时，
验收记录会明确标注；下载操作拦截只用于避免测试安装器实际执行。
Intel 包在 Apple Silicon / Rosetta 下验收不代表原生 Intel 验收；
Windows 真机安装、DPAPI、重启及卸载仍需单独验收。
旧版公开发布物在这些验收完成前保留。

构建来自当前工作区，包含尚未提交的改动。Git 基线不能独立复现该安装包，
构建来源及文件校验记录保留在本地发布证据目录。
