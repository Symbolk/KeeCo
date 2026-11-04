# 日程客户端唤起与首页卡片验收

2026-10-25，在当前工作区、macOS 日常宿主及 8080 页面验证。

## 实现

- 首页与项目日程列表共用 `AgendaEventCard`：来源 Logo、标题、时间、状态、打开会议；首页标题仍可进入对应日程。
- `open-meeting` 只接受日程 ID。后端重新校验账号归属、来源和日程可用性，再将已存的官方邀请链接与会议号交给受信宿主；此操作不创建 KeeCo 会议会话或启动 KeeCo 录音。
- 宿主构造固定的飞书或腾讯 URL Scheme，先检查系统注册的客户端。未注册、启动抛错或无法取得会议号时，打开原官方 HTTPS 邀请；两条路径均失败时保留可重试错误。
- 腾讯连接器从官方 CLI 保留 `meeting_code`，日程不读取凭据。日常来源重新同步后，8 条已有会议均带有效会议号。
- 回执只表示系统已接受打开请求，不表示入会成功。客户端分支保留“打开官方网页”补救入口。
- 腾讯协议实测会直接入会，卡片已明确显示“直接入会，音视频及录制按客户端设置”。飞书实测进入预览，由用户点击加入。

协议依据：[腾讯官方 SDK Scheme 文档](https://github.com/Tencent-Meeting/TencentMeetingSDK/blob/main/Docs/Common/TencentMeetingSDK%EF%BC%88TMSDK%EF%BC%89%E6%8E%A5%E5%8F%A3%E5%8F%82%E8%80%83%E6%96%87%E6%A1%A3.md)、[飞书官方邀请页客户端代码](https://sf1-scmcdn-cn.feishucdn.com/obj/feishu-static/byteview/vc/static/js/landing-pc-e63ba064021be5023929.js)、[Electron 协议处理器检测](https://www.electronjs.org/docs/latest/api/app/)。

## 实际验收

- 独立 SQLite、附件目录、随机临时密钥、专用 cookie；仅借用日常宿主 `meeting.open`，没有访问日常密钥库。入口 `scripts/acceptance/agenda-native.mjs`，可用环境变量传入本人会议邀请，默认无效测试号码。
- 隔离首页点击飞书卡片：真实飞书会议进程显示对应号码的入会预览；没有点击加入。
- 隔离首页点击腾讯卡片：无效会议号传入真实客户端，显示“会议不存在”。
- 日常首页点击真实腾讯会议：进入对应会议，只有本账号，麦克风和摄像头关闭。腾讯按其既有设置自动录制、转写；原生退出按钮无法稳定自动化，用户确认已结束，随后看到腾讯首页。未删除腾讯侧可能生成的录制产物。
- 独立卡片缺少会议号时：宿主返回 `web`，系统 Chrome 实际打开对应官方邀请页，显示会议名称、号码与待开始时间。
- 两个应用均已安装；“未安装”和“已注册但启动失败”以可注入系统端口测试覆盖，没有在本机卸载应用，不能视为物理卸载验收。
- 首页日期筛选、全部日程导航、来源 Logo、当前日程状态正常。390px 卡片和页面均无横向溢出；恢复原视口。
- 隔离服务器、SQLite 与附件已清理，24322 不再监听。日常 4310 进程工作目录仍为当前 KeeCo 工作区，8080 返回 Vite 当前代码；热更新保持开启。

截图和执行回执位于 `.local/agenda-native-acceptance/`：`home-cards.png`、`home-cards-narrow.png`、`feishu-client.png`、`tencent-client.png`、`tencent-returned-home.png`、`web-fallback.png`、`native-launches.json`、`report.json`。最后一份报告 `cleaned=true`。

## 自动检查与边界

- 会议协议、宿主控制、日程所有权与腾讯 CLI：55 项通过。
- 首页与会议打开、定位、会话交接：20 项通过；补充客户端行为提示和网页补救入口断言后，打开按钮 7 项再次通过。
- contracts、桌面和 API TypeScript 构建通过；本次前端与协议文件 ESLint 通过。
- 完整 personal-local 日程项目、会话和重启集成测试 1 项通过，共 76 项相关用例。
- 全量前端类型检查当前存在其他文件错误：`ForkPane.tsx` 的 `forkSession`、`OfficeSnapshotPreview.tsx` 的 `readSessionOfficeSnapshot` 未定义，以及 `SessionComposerInput.tsx` 的 `contextCompression` 类型不匹配。本次没有改动这三个文件；不能宣称全量前端检查通过。
- 本轮为 macOS 当前工作区验收，不代表 Windows、安装包或在线 Web 可调用本机宿主。在线 Web 没有受信宿主时沿用官方邀请网页。
- 原生客户端使用其当前登录账号；KeeCo 来源的账号授权不替代或切换客户端登录身份。
