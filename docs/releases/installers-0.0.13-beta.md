# KeeCo 0.0.13-beta 测试安装包

发布日期：2026-10-27。桌面发布代码：a3b742e8dcd26e74b3a9c49625bcdde023465e5a。

## 更新内容

- 集成统一自动化插件、业务流程生成与浏览器执行改动。
- 更新会议内容呈现、模型来源标识、插件与账号连接、扫码入口及移动布局。
- 更新扣嗒浮窗和共享会话交互。

## 安装

桌面提供 Windows x64 EXE、macOS Apple 芯片 DMG 和 Intel DMG，均为完整安装包。核对 SHA256SUMS.txt 后退出 KeeCo；Windows 运行安装向导，macOS 将 KeeCo.app 拷贝到应用程序目录。保留个人数据及操作系统钥匙串。

macOS 为 ad-hoc 签名、未公证；Windows 未作发行签名。本轮采用完整包手动更新，不宣称已签名自动更新通过。

## 验收和已知限制

Apple 芯片和 Rosetta 下的 Intel 包完成隔离安装、启动、默认账号、设置持久化、退出与重启；安装包共享界面完成 140 次桌面和窄屏入口检查，页面无脚本异常或横向溢出，但账号相关页面的 /api/v1/account/login-methods 接口返回 404，整体验收未通过；登录方式读取／管理不可按已通过能力宣传。Windows 完成构建及文件、压缩载荷校验，Windows 和原生 Intel 真机安装仍待验收。

仓库全量检查没有全部通过，具体失败和实际测试数见 ACCEPTANCE.json；不能据此宣称所有业务流程已通过。实际模型供应商、物理音频、摄像头和真机升级未完成验收。

Android 和 iOS 同步提供测试包，分别查看其下载页的安装限制。iOS 仅限现有开发描述文件授权设备，有效期至 2026-10-30 20:13:15（北京时间），不属于 App Store 或 TestFlight 发布。

保留旧版公开下载以便恢复。本次仅更新安装包和下载目录，不部署云端业务服务，不修改 Gitee Release。

## 下载

- [桌面客户端下载](https://testplatform.tlaic.ac.cn/download)
- [Android](https://testplatform.tlaic.ac.cn/downloads/mobile/android/)
- [iOS](https://testplatform.tlaic.ac.cn/downloads/mobile/ios/)
- [校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.13-beta/SHA256SUMS.txt)
- [验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.13-beta/ACCEPTANCE.json)

## 发布后核验

- Windows x64、macOS Apple 芯片／Intel、Android APK、iOS IPA 的服务器文件和 HTTPS 完整文件哈希核对通过，支持 Range 206；缺失文件返回 404。
- beta 桌面下载目录和两个移动下载页已更新至 0.0.13-beta。安装后的客户端通过真实 HTTPS 下载目录检查，三种桌面链接、CSP／CORS 正常；不代表原生自动安装更新通过。
- 三种桌面包分别核对 1,184 个前端文件、1,925 个后端编译文件和 28 个宿主文件，宿主 ASAR 一致；移动包分别核对 1,204 个界面资源及受信运行代码，均与固定源码相符。
- Android 独立模拟器安装启动和 27 项原生检查通过；iOS 131 项通过、1 项失败、2 项跳过。iOS 失败为移动导航与键盘用例，未将失败改写为通过。模拟器、临时数据和验收钥匙串已清理。
- 全量前端：5,271 项通过、38 项失败；初始工作区后端回归：448 项通过、4 项失败、5 项跳过。固定源码的针对性回归为 38 项通过、1 项失败，失败为 Skill 创建后续执行的 input_reconciliation_required。边界检查仍有 5 项违规，未宣称全仓检查通过。
- 账号页面登录方式接口 404 导致安装后界面整体验收未通过；其余 140 次入口检查完成，无页面脚本异常或横向溢出。保留旧版公开安装包。
- 本次提交包括开始任务时的全部工作区改动（24b05646）和移动版本号（a3b742e8）。打包期间其他任务继续修改自动化及执行恢复代码，因此发行固定到 a3b742e8，后续未完成改动保留在原工作区，未混入本版。
- 公开桌面下载页和两个移动下载页在 1440、768、390 像素下检查通过；桌面平台展开入口与三个新版链接可用，无页面脚本错误或横向溢出。
