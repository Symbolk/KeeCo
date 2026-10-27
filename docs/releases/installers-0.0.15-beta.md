# KeeCo 0.0.15-beta 测试安装包

发布日期：2026-10-27。运行代码：28ca9e8f944bd125e9526094c4f8d78248f77d71。

## 更新内容

- 整合自动化审批、取消和任务管理，保留真实模型发起与授权链路。
- 接入已连接模型的创建器流程，修正用量约束和恢复验收。
- 修复移动审批请求传输和确认卡片交互，更新 Android 图标。
- 会话保留最新计划，改善继续执行、重载和结束后的展示。
- 包含 0.0.14-beta 的文件夹项目文件发现与资料分析修复。

## 安装

提供完整 Windows x64 EXE、macOS Apple 芯片和 Intel DMG。核对 SHA256SUMS.txt 后退出 KeeCo；Windows 运行安装向导，macOS 将 KeeCo.app 拷贝到应用程序目录。保留个人数据及系统钥匙串。

macOS 为 ad-hoc 签名、未公证；Windows 无发行签名。本轮采用完整包手动更新，原生自动更新尚未验收。

## 实际验收及限制

真实连接 sophnet/qwen3.7-max，使用隔离数据，完成自动化拒绝创建、创建、修改、暂停、恢复、查询、定时执行和删除；保留执行历史，临时数据已清理。

固定发布源码：前端专项 289 项通过；后端 125 项中首次 124 项通过、1 项在并行构建时超时，随后单独启用真实界面流程复核通过。审批和计划界面通过桌面及窄屏、键盘、重试和状态恢复专项检查。

Apple 芯片和 Rosetta 下的 Intel 包完成隔离安装、启动、默认账号、钥匙串、设置持久化、退出和重启。Windows 完成 EXE 和压缩载荷完整性及包内文件核对；Windows 和原生 Intel 真机安装仍待验收。包内前端、后端、宿主文件与固定源码一致，数量见 ACCEPTANCE.json。

全仓检查并非全部通过：探索性前端回归为 5283 通过、47 失败，检查期间存在另一任务的并行修改；全仓 lint 和工具类型检查仍有既有失败。旧版桌面登录方式接口 404 由独立的点击无响应任务处理中，本版未纳入。不能将本轮专项通过视为全仓或全平台验收通过。

本轮更新测试云端、桌面和移动测试包。移动端签名、模拟器测试和真机限制详见各移动下载目录。Windows、原生 Intel 和手机真机完整安装、覆盖升级仍待验收，保留旧版下载。没有更新生产或 Gitee Release。

## 下载

- [客户端下载](https://testplatform.tlaic.ac.cn/download)
- [校验和](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.15-beta/SHA256SUMS.txt)
- [验收记录](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.15-beta/ACCEPTANCE.json)
