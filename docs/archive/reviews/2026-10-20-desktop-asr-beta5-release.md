# 企业 ASR 桌面安装包验收：0.1.0-beta.5

本版将当前工作区的实时 ASR 目录、企业设备转发和会议转写模型选择打入完整 macOS DMG / Windows EXE。服务器配置见 [百炼测试配置记录](2026-10-20-bailian-asr-test-configuration.md)，安装和使用说明见 [beta.5 发布说明](../releases/desktop-0.1.0-beta.5.md)。

## 构建来源

- Git 基线：`1934d7a4a81993446785c015694b448130a35b72`，包含工作区未提交改动；发布标签仅代表基线。
- server/client 构建通过。三个目标打包时的源码 diff 摘要一致，均为 `c9412e691e385c882263b5e2ba1ff09a0d37b210a577616d32490416c600ffe2`。
- 4364 个源码输入的哈希清单、各平台 stage-plan、build-info、打包产物和日志在 `.local/desktop-release/0.1.0-beta.5/`。打包钩子核验了后端与 Node 运行时文件、目标架构和完整性。
- 没有把模型 Key、个人数据库或已授权设备身份打入安装包；没有切换日常工作区服务或部署生产。

## 实际验收

| 项目                        | 结果                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ASR 定向测试                | 4 文件，45 项通过                                                                                                                                                      |
| ASR 测试类型修正后复测      | 2 文件，8 项通过；修正注入 payload 与 mock 类型，不改变产品实现                                                                                                        |
| 工具及测试 TypeScript       | `tsc -p tsconfig.tools.json --noEmit` 通过                                                                                                                             |
| 本轮验收脚本及相关测试 lint | 通过                                                                                                                                                                   |
| Apple 芯片安装              | 从 DMG 复制安装，首次启动、OS 钥匙串、SQLite、本地 default UUID v7、前端资源、设置读写、退出回收、重启持久化通过                                                       |
| Intel 包安装                | 同上，在 Apple 芯片机器经 Rosetta 运行；原生 Intel 待验收                                                                                                              |
| 两个 Mac 安装包企业 ASR     | 企业设备连接、三个 ASR 模型可见、无客户端供应商 Key、真实渲染器录音及 AudioWorklet、企业转发、转写尾句、录音附件、刷新保留选择、退出企业移除模型且个人配置保留，均通过 |
| 三个真实百炼模型            | 在测试服务器分别使用合成中文音频完成真实识别；不是安装包的真实麦克风验收                                                                                               |
| Windows                     | 完整 EXE 构建及文件校验通过；真机安装、DPAPI、系统麦克风授权、重启和卸载待项目负责人验收                                                                               |

新增可重放入口 `scripts/acceptance/desktop-enterprise-asr.ts`。企业侧使用独立 TEST 临时 schema，安装版使用临时 SQLite、附件、Cookie、浏览器配置和钥匙串。模型上游明确为协议模拟器，真实录音链路输入为系统生成的合成语音。所有通过及失败轮次都执行清理；通过证据位于 `acceptance-arm64/`、`acceptance-x64/`、`enterprise-asr-arm64-verified/` 和 `enterprise-asr-x64-confirmed/`。

验收脚本等待录音保存与控件恢复后才刷新，已保存数据的断言先于刷新确认；不会把异步上传中的 UI 状态误判为附件丢失。早期脚本的异步保存、首启弹窗等待和刷新确认失败记录保留，未将失败轮次计为通过。

## 发布约束

Mac 为 ad-hoc 签名，Windows 无发行签名；自动更新通道关闭，使用完整安装包手动更新。原生 Windows 验收未完成，因此保留 beta.2、beta.3、beta.4 的服务器公开目录，不清理旧版本。用户于本轮明确取消后续 Gitee 发布，本版只更新测试服务器目录和客户端下载链接；既有 Gitee 记录不变。发布仅包含三个安装包、说明、SHA256SUMS 与去除本地路径和用户身份的 ACCEPTANCE.json；内部 publication-plan 和测试配置不发布。

发布使用服务器下载挂载外的临时目录，核验文件后原子移入版本目录。HTTPS 完整回读、Range、附件响应、下载目录切换和已安装客户端读取线上目录的最终回执保存在同一发布证据目录。

2026-10-20 发布完成：三个安装包的服务端散列与 HTTPS 完整回读散列一致，Range 206、附件响应、缺失文件 404 和 API 健康检查通过。客户端下载目录原子切换到 beta.5，CORS 与 no-store 头通过。已安装 Apple 芯片客户端在无网络拦截下显示线上平台下载卡片，全部三个链接均指向 beta.5；证据为 `https-verification.json`、`catalog-verification.json` 和 `downloads-installed-verified/report.json`。下载页旧验收选择器已同步为平台卡片；本轮只验证实际目录，未运行模拟自动更新传输。

没有创建或修改 Gitee Release、附件或下载链接。AGENTS.md、桌面 README 与测试部署 README 已持久化用户“只发布测试服务器并更新客户端下载链接”的新约定。
