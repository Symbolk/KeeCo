# KeeCo 桌面测试版 0.0.8-beta

构建来源：北京时间 2026/10/22 09:58:01 捕获的当前工作区，含未提交改动。
源码摘要：062b4709ecceb7f1fe47a0f85a066c6cbcb2cbc2211feb40d701cf082875a20e；Git 基线：aded3c4d1422fb1efd73920887ee1a4a16f5b846。
额外修正打包校验器以严格验证通用 Mach-O 的每个架构切片；未知格式、错配和越界仍拒绝。
三个目标使用同一份固定源码和依赖锁。Git 基线不能单独复现未提交的改动。

## 下载与安装

- [macOS Apple 芯片](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.8-beta/KeeCo-0.0.8-beta-mac-arm64.dmg)
- [macOS Intel 芯片](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.8-beta/KeeCo-0.0.8-beta-mac-x64.dmg)
- [Windows x64](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.8-beta/KeeCo-0.0.8-beta-win-x64.exe)
- [SHA-256 校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.8-beta/SHA256SUMS.txt)
- [实际验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.8-beta/ACCEPTANCE.json)

均为完整安装包，无需合并分卷。退出 KeeCo 后，macOS 打开 DMG，将 KeeCo.app 复制到应用程序目录并替换旧版；Windows 运行 EXE，按向导安装。保留个人数据目录，不删除钥匙串或已有数据。首次个人本地使用无需注册登录。

## 统一版本号与更新

客户端、安装包、下载目录和更新元数据统一使用 SemVer：0.0.8-beta，主／次／补丁版本各允许 0–999。
历史 0.1.0-beta.N 按标准 SemVer 高于本版，本次编号调整不会触发旧客户端的新版通知。请使用上面的完整安装包手动安装，不放宽自动降级限制。
本版保留版本通知和完整安装包手动下载；未启用自动执行安装器或签名增量更新。

## 实际验收与已知限制

- Apple 芯片：从 DMG 安装到隔离目录，默认账号、静态资源、设置、插件目录、退出清理、重启后账号与设置保留通过。
- Intel 包：同样的安装检查在 Apple Silicon/Rosetta 下通过，原生 Intel 真机仍待验收。
- Windows x64：完整 EXE 构建、原生架构及包内文件一致性通过；Windows 真机安装、DPAPI、重启与卸载待验收。
- 两个 macOS 包的真实宿主／preload／更新界面与原生菜单隔离检查通过；更新版本和传输模拟、最终下载打开拦截均有记录，不代表更新安装器已验收。
- 222 项桌面／原生宿主回归、11 项下载和更新界面测试、后端／前端构建和前端类型检查通过。本次未运行全量产品测试。
- 安装验收使用独立 SQLite、附件、cookie、浏览器目录和钥匙串身份，结束清理；不访问日常个人数据。
- 真实模型、第三方登录、会议录音、物理麦克风／系统声音、系统日历权限及企业资源端到端行为不由安装冒烟代替。
- macOS 为 ad-hoc 签名，未获 Developer ID 签名或 Apple 公证；确认来源和校验和后，按 macOS“隐私与安全 → 仍要打开”提示操作。Windows 无发行签名，可能显示未知发布者。

Windows 和原生 Intel 验收未完成，旧版服务器下载目录保留。仅发布到测试服务器，不修改 Gitee 发布记录。
