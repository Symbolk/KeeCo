# KeeCo 0.0.11-beta 测试版

发布日期：2026-10-26。运行代码提交 a7792a52；后续 c1bfa83b 仅修正版本测试。测试服务发布标识 independent-execution-d1912e6edd71。

## 安装

Windows x64 EXE、macOS Apple 芯片和 Intel DMG 均为完整安装包，无需合并分卷。先核对 SHA256SUMS.txt 并退出 KeeCo，再运行 Windows 安装向导，或打开对应芯片的 DMG 将 KeeCo.app 拷贝至应用程序目录。个人数据与操作系统钥匙串保留。

macOS 为 ad-hoc 签名，未公证；Windows 无发行签名。当前采用手动完整包安装，未启用签名自动更新。

## 本轮验收

- Apple 芯片 DMG：隔离安装、内置后端和前端、免登录默认账号、钥匙串、设置与插件目录、退出清理及重启持久化通过。
- Intel DMG：上述流程在 Apple Silicon/Rosetta 下通过；原生 Intel 真机待验收。
- Windows EXE：构建、架构、前后端与宿主文件一致性及压缩载荷校验通过；Windows 真机安装、DPAPI、重启与卸载待验收。
- 124 项桌面回归、51 项前端针对性测试、会话与分身两项端到端回归、Worker 在源端/API 离线及强制退出后的恢复测试通过。35 个入口在桌面和本机 Web 的 1440/390px 布局通过隔离冒烟，页面异常为空。
- 测试服务器通过独立数据库迁移、登录、受控模型协议、项目搜索工具、静态资源校验，以及现有数据升级和恢复演练。账号与资源 ID 保持不变。切换前保存数据库、附件、插件配置和工作目录备份。
- Android 调试 APK：36 项 JVM、21 项原生隔离测试和独立模拟器首页启动通过。
- iOS 开发 IPA：归档、签名校验和 99 项原生隔离测试通过，仅限描述文件授权设备，有效期至 2026-10-30 20:13:15（北京时间）。不是通用安装包、App Store 或 TestFlight 发布。

## 已知问题与未验收范围

- 管理台 AgentWorkbenchPage 仍有 6 项自动化测试失败，涉及名称字段定位、沙箱/A2A 保存与草稿冲突恢复；44 项通过。不能据此宣称管理台编辑流程全部通过。
- 首轮构建和部分全量测试受本机磁盘耗尽影响；清理可重建打包中间产物后，构建和上述针对性验收已重跑。全仓测试未全部通过。
- 原生 Intel、Windows 和移动真机安装、升级、完整真实模型及第三方服务流程仍待验收。既有云端 text-tools 内容摘要不匹配、keeco-office 配置缺失的历史告警不在本次修复范围。
- 旧版公开安装包保留。本次仅发布测试环境，不变更生产环境或 Gitee Release。

## 下载

- [客户端下载](https://testplatform.tlaic.ac.cn/download)
- [Android 测试包](https://testplatform.tlaic.ac.cn/downloads/mobile/android/)
- [iOS 开发测试包](https://testplatform.tlaic.ac.cn/downloads/mobile/ios/)
- [校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.11-beta/SHA256SUMS.txt)
- [验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.11-beta/ACCEPTANCE.json)
