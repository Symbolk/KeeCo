# KeeCo 0.0.10-beta 统一测试版

发布日期：2026-10-24。应用端双语、Android 与 iOS 工程已集成并推送 test。管理台双语另批处理。
桌面源码提交 fb66af4e；服务源码 0c2c7825（服务发布标识 independent-execution-f8c74b6a98d3）；移动源码 f554083f。后续差异分别仅为 iOS 测试修正、桌面退出竞态修复及发布记录，不影响已验收的服务/移动业务代码。

## 安装

三个桌面文件均为完整安装包，不需分卷合并。先退出 KeeCo，macOS 打开对应芯片的 DMG，将 KeeCo.app 拷贝至应用程序目录；Windows 运行 EXE 按向导安装。保留个人数据及操作系统钥匙串。请先核对 SHA256SUMS.txt。
macOS 使用 ad-hoc 签名，未获得 Developer ID 签名/公证；Windows 无发行签名。 / Package integrity passed; native Windows install, DPAPI and uninstall pending; unsigned.系统可能提示未知开发者，请核实来源并使用系统提供的安装指引。当前为手动完整包安装，未发布签名自动更新元数据。

## 验收与已知限制

- Apple Silicon DMG：隔离安装、内置后端/前端、免登录默认账号、系统钥匙串、设置/插件目录、退出清理和重启持久化通过。
- Intel DMG：相同流程在 Apple Silicon/Rosetta 下通过；原生 Intel 真机待验收。
- 修复了启动期间退出后错误窗口被重新创建的竞态，修复后重新打包并复验。
- Windows EXE：构建、架构/包内文件一致性和压缩载荷校验通过；Windows 真机安装、DPAPI、重启和卸载待验收。
- 三种桌面包前端、后端、宿主文件一致性校验通过。37 项桌面针对性回归通过。未把构建通过计作真机验收。
- 测试服务通过独立 PostgreSQL 的迁移、登录、模型协议模拟、工具执行和静态资源验收；旧数据在独立数据库中完成升级与恢复演练，账号/资源 ID 保持不变。上线前备份数据库和附件，上线后公网健康/未登录鉴权/资源哈希校验通过。
- 应用端共享 UI 在 1440/768/390 宽度隔离验收语言切换、输入草稿和布局；未由此宣称所有原生能力在各端完全一致。
- Android 提供调试 APK，33 项 JVM 和 82 项原生测试通过，独立模拟器启动与实际英文切换通过。真实企业聊天、OEM 真机、生产签名和升级安装待验收。
- iOS 提供开发签名 IPA，仅限描述文件已授权设备，有效期至 2026-10-30 20:13:15（北京时间）。不是通用安装包、App Store 或 TestFlight 发布。原生测试 220 项通过、2 项因测试宿主签名限制跳过、1 项超时断言修复后单项复测通过。iPhone/iPad 模拟器启动通过，真机安装与完整功能验收待完成；iPad 项目列表明确显示移动宿主尚未接入。
- 真实模型、第三方登录、外部智能体、录音、推送、系统权限等完整业务流程不由本轮安装冒烟代替。
- 所有验收使用独立数据库、附件、cookie、浏览器目录、钥匙串或专用模拟器并清理。日常工作区继续运行最新代码及 personal-local SQLite。

## 下载入口

- [统一客户端下载页](https://testplatform.tlaic.ac.cn/download)
- [Android APK 与说明](https://testplatform.tlaic.ac.cn/downloads/mobile/android/)
- [iOS 开发 IPA 与说明](https://testplatform.tlaic.ac.cn/downloads/mobile/ios/)
- [桌面校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.10-beta/SHA256SUMS.txt)
- [实际验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.10-beta/ACCEPTANCE.json)

Windows、原生 Intel 和移动真机验收尚未完成，旧版公开目录保留。仅发布测试环境，不变更 Gitee Release。
