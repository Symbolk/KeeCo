# 飞书连接器与日常日程验收

2026-10-25，本机当前工作区 personal-local / SQLite；个人飞书账号 zhpeng，测试应用 KeeCo。未切换发布快照、云端数据库或旧企业应用。

## 实现边界

- `connections/feishu` 为独立 Cordis 插件，注入 `connections` 和 `credentials`，拥有应用配置、OAuth / PKCE、授权尝试恢复、身份校验、令牌续期、断开和只读日历适配器。
- 授权 API 为 `/api/v1/connectors/feishu`；此前回调地址保留为兼容路径，由独立连接器处理。日程接口只消费 connectionId、calendarId 和标准日程数据，不接受飞书 App Secret 或 token。
- 应用密钥与令牌统一由凭据服务加密，主密钥沿用桌面宿主钥匙串。没有导入、解密或迁移官方 CLI 缓存到产品连接。
- 新授权请求范围：`calendar:calendar:read`、`calendar:calendar.event:read`、`offline_access`。官方页面还显示测试应用历史已获日历写入权限；不能宣称该应用整体历史授权已收窄。KeeCo 适配器仅注册日历列表和日程读取操作。
- 修复 peers 插件未声明 `deviceDiscovery` 注入导致完整装配失败。飞书插件加入 personalLocal profile；卸载日程消费者不卸载飞书连接器。
- 授权状态返回时立即恢复读取，异步操作提供等待状态；同步失败保留已选日历供重试。断开连接保留卡片，卡片明确显示连接已断开并禁止新建会议交接；已有会议会话仍可查看。

## 真实账号与日常页面

经用户确认添加 `http://127.0.0.1:4310/integrations/meeting-agenda/feishu/callback`。在本机日程入口配置 KeeCo 应用，并通过飞书官方页面以 zhpeng 周鹏续接已有授权。飞书日历接口返回的账号标签为“用户946962”，这是提供方返回值。

日常来源已读取两条由用户授权创建的外部测试日程（北京时间）：

| 日程                      | 时间                    | 入会链接         |
| ------------------------- | ----------------------- | ---------------- |
| KeeCo 开发测试 · 飞书会议 | 10 月 25 日 10:00–10:15 | 已保留           |
| KeeCo 开发测试 · 日程安排 | 10 月 25 日 10:30–10:45 | 无，保持普通日程 |

开发期间工作区持续热更新，首轮界面挂接被页面重载打断；通过正式本机 API 完成来源挂接后，实际点击日程来源的“同步”再次读取飞书，核验同步时间推进、两张卡片 ID 不变和刷新恢复。隔离环境另外完成从配置、回调、日历选择到卡片保存的完整 UI 路径。没有向日常库注入协议夹具或另建验收项目；原手动来源保持不变。

真实私有证据位于 `.local/feishu-cli-validation/`：`native-callback-saved.png`、`native-daily-cards.png`、`native-daily-report.json`。报告 `passed=true`，真实卡片为后端分配的 UUID v7，连接在后端开发热重启后仍有效。8080 页面仍使用工作区 Vite 前端及 4310 API。

## 隔离检查

- 后端：`tests/meeting-agenda*.test.ts`、`tests/local-meeting-agenda.test.ts`、`tests/connections-plugin.test.ts`，共 70 项通过；包含 PKCE 单次交换、加密存储、账号隔离、来源校验、令牌并发续期、撤销、失败保留快照、完整插件依赖和独立连接器生命周期。
- 前端：MeetingFeishuCalendar、MeetingTencentCli、MeetingAgendaPlugin、MeetingAgendaText、MeetingAgendaFocus，共 22 项通过。覆盖凭据保存失败保留输入、授权回到连接器接口、日历选择、同步重试、撤销态禁用交接。
- `scripts/acceptance/feishu-connector.mjs` 启动独立 SQLite、附件、cookie 和随机内存密钥；飞书 HTTP 为显式协议夹具。浏览器实际验证配置键盘提交、回调、选择日历、同步、刷新、390px 弹窗／卡片、断开保留记录。证据 `.local/feishu-connector-acceptance/`。`browser-report.json` 记录 UI 结果，`cleanup.json` 记录清理结果；夹具不得冒充真实供应商授权。
- 后端构建、前端类型检查、相关新后端文件 ESLint 和差异空白检查通过。未执行无关全仓测试。

## 限制与安全记录

本轮为当前 macOS 工作区的本机后端与 Web 页面验收，不代表安装包、Windows 或在线 Web 已验收。真实令牌尚未等待到过期时间；续期和并发轮换在隔离测试中验证。新原生连接不依赖飞书 CLI；此前 CLI 授权和早期转换报告仅为历史调研证据。

读取飞书应用配置时，一次浏览器工具的严格选择器异常回显了 App Secret。已向用户说明，后续未再次输出或写入证据文件，也未擅自重置供应商密钥。该测试应用密钥仍需由用户在飞书后台轮换，然后更新连接器配置并重新授权；不得将本次验收解释为已完成密钥轮换。
