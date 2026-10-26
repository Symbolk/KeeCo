# KeeCo 0.0.12-beta 测试版

发布日期：2026-10-26。运行代码提交 fad6a778。测试服务发布标识 independent-execution-fd3a87524bbd。

## 本轮更新

- “知伴”更名为“扣嗒”，机器人融入 KeeCo Logo，移除顶部拖拽点。
- 浮窗保留共享输入与必要确认，历史在主应用同一会话查看；新增执行数量、执行呼吸灯、邻近日程和新增待办提示，支持免打扰和减少动态效果。
- 授权入口、连接器网页授权、日程会议记录与导航路径调整，保留原有账号、资源和授权边界。

## 安装

Windows x64 EXE、macOS Apple 芯片和 Intel DMG 均为完整安装包，不需要合并分卷。先核对 SHA256SUMS.txt 并退出 KeeCo；Windows 运行安装向导，macOS 打开对应芯片的 DMG，将 KeeCo.app 拷贝至应用程序目录。个人数据与操作系统钥匙串保留。

macOS 使用 ad-hoc 签名、未经公证；Windows 没有发行签名。采用手动完整安装包更新，不宣称支持已签名自动更新。本轮移动下载继续使用已有 0.0.11-beta 包。

## 实际验收

- Apple 芯片 DMG：隔离安装、内置后端与前端、默认账号、钥匙串、设置、退出重启与持久化通过。
- Intel DMG：上述隔离流程在 Apple Silicon/Rosetta 下通过；原生 Intel 真机未验收。
- Windows EXE：构建、包内文件一致性、NSIS 及内部压缩载荷完整性校验通过；Windows 真机安装、DPAPI、重启和卸载未验收。
- 前端 252 项、后端 71 项及 Worker 源端/API 离线和崩溃恢复回归通过；扣嗒原生隔离验收 17 项、网页授权隔离浏览器流程通过。
- 最终测试镜像完成独立数据库迁移、登录、受控模型和项目工具流程、静态文件完整性验证；现有数据副本升级及恢复演练通过，身份与资源 ID 保持一致。

## 已知问题与边界

- GitHub/Gitee 产品 OAuth 应用尚未在真实平台注册和部署；缺少受控凭据时明确显示未启用，不要求普通用户填写产品应用 Secret。
- 全仓 check 仍有 226 个 lint 错误和 7 个警告，边界检查也有未解决问题；不能宣称全仓检查通过。
- 模型和第三方授权验收使用受控 fixture，不代表真实提供方或物理会议音频采集已验收。
- 保留旧版公开安装包，等待尚未完成的原生平台验收。本次发布测试环境，不变更生产环境或 Gitee Release。

## 下载

- [客户端下载](https://testplatform.tlaic.ac.cn/download)
- [校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.12-beta/SHA256SUMS.txt)
- [验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.12-beta/ACCEPTANCE.json)

## 发布后核验

- 测试站 API 与 Worker 已运行 `keeco:unified-0-0-12-beta`，公开健康检查返回 `independent-execution-fd3a87524bbd`；首页 JS/CSS 与最终镜像清单的 SHA-256 一致，未认证业务接口返回 401。
- 三个完整安装包、安装说明、发布说明、验收记录和校验和均通过 HTTPS 完整文件哈希核验；安装包支持 Range 206，缺失文件返回 404。beta 下载目录已原子更新，旧版下载保留。
- 安装后的 Apple 芯片客户端使用真实 HTTPS 下载目录验证 CSP/CORS 与全部三种新版链接；未模拟下载目录，隔离数据和钥匙串条目已清理。网站下载页在 1440、768、390 像素宽度下无脚本错误或横向溢出。
- 首次服务切换因网关尚未监听导致检查立即回退，旧版恢复后补足有界就绪重试，第二次切换成功；两次切换的私有备份与日志均保留。数据库迁移内容本轮无变化，升级副本与恢复演练均通过。
- 测试服务源码归档对应运行提交 `fad6a778`；后续提交仅补充此发布记录与部署说明。本地继续运行当前工作区的 `scripts/dev.ts` 和 SQLite。
