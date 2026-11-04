# 移动端设置误显账号修复

## 用户要求与范围

用户原话：“我没有连接任何企业，设备，但是我的移动端却有账号信息，这个就很不正确，说明你之前设计的部分没有处理完整”。

问题截图：`/tmp/codex-remote-attachments/01a18dd6-df84-7333-8f08-cdf1ff299262/F60C4FEF-2D25-4EBF-9333-7A9A525F7A4B/1-照片-1.jpg`。此图是故障证据，不是要求保留账号入口的设计稿。

当前依据：AGENTS.md、客户端本机所有者设计、身份总纲、视觉令牌与设置页面骨架。已有身份迁移由其他工作继续推进，进度见 `2026-10-30-client-local-owner-migration.md`；不覆盖其未提交改动。

验收：客户端无论连接空、加载中、失败或已连接，都不出现本地头像/“我的账号”、账号设置及登录入口；移动/桌面共享分类依据主体契约；旧账号入口落到设备或连接并保留返回上下文；Web 真实账号入口保留；实际窄屏、宽屏和键盘路径截图检查，验证使用隔离存储。宿主不返回伪账号字段，不改归属，不以 UI 修复宣称整个身份迁移或安装包验收完成。

不做：发布/提交、删除或重键日常数据、修改云端账号规则、另建身份系统、模型调试及无关全站重构。

## 代码事实与进度

- 已定位：MobileSettingsIndex 将 authenticated 一律显示为头像/我的账号，未判断 local-owner；settingsNavigation 原生白名单仍含 account。
- 已定位：SettingsCenter 与移动目录依赖 account/connection 的异步 mode，仅隐藏用量/账单；加载及失败时入口与身份不一致。
- 当前移动受信宿主及共享 AuthContext 已有 kind=local-owner、ownerId/deviceId/deviceName/scope；映射不含 accountId，name/email 为空。本轮继续核验，不以此证明既有安装包已更新。
- 已完成：移动设置不再把本机会话认证投影为用户头像/“我的账号”；原生启动中和未认证状态也不显示登录按钮。共享设置按 local-owner / 原生宿主分类为“设备与连接”，不再读取 account/connection 来决定本地主体，移除本地账号、API Keys、用量和账单入口。Web 账号目录保留。
- 已完成：共享 SettingsProfileLayout 在挂载账号内容前把旧 /profile、/card 转到设备，账号 API Keys/用量/账单/insights 转到连接；保留 location.state，replace 避免返回循环。
- 本轮未修改任何宿主身份或数据迁移实现、日常配置、日常数据、安装包或运行目录。

## 验收与证据

- 客户端 5 个定向套件 **119/119 通过**：设置目录/路由、AuthContext、移动桥接传输、WorkspaceAccountMenu。原有记忆用例缺少已迁移为插件的 UI 装配；测试中补充真实 createApplicationUI + UISurfaceProvider 并 dispose，未改变产品行为。日志 `/tmp/keeco-mobile-settings-tests.log`。
- 客户端类型检查、完整客户端构建通过（`/tmp/keeco-mobile-settings-client-build.log`）；改动文件 ESLint、Prettier 与样式令牌检查通过，未抬高基线。全量 `npm run check` 在 lint 阶段被现有 **227 errors / 5 warnings** 阻塞（未命中本次改动），后续阶段未执行；日志 `/tmp/keeco-mobile-settings-check.log`。
- 全仓服务端构建遇到 `apps/mobile/host/harness-runtime.ts` 引用 portable 未导出的 SystemCapabilityCatalog，日志 `/tmp/keeco-mobile-settings-build.log`。不能称全仓构建通过。
- 实际运行 `scripts/acceptance/mobile-settings-owner.mjs`，使用当前编译 API、工作区 Vite、独立临时 SQLite/附件/cookie/随机宿主密钥。真实 /me 为 local-owner，没有 accountId/email/displayName，远端连接为空；不调用模型。`passed=true, cleaned=true, pageErrors=[]`。
- 浏览器 320/390/1440px 无横向溢出；键盘进入设备页并返回正常；阻断连接状态读取仍不出现账号 UI；六条旧账号路径均按预期跳转。证据 `.local/mobile-settings-owner/report.json` 与同目录截图。已查看 390 和 1440px 截图，对照用户故障图：顶部伪头像/我的账号已移除，账号分组改为设备与连接，账号行已移除；设备、服务连接、常规、版本入口保留。浏览器宿主另有考拉/通知/下载能力，不能把截图称为原生 iPhone 页面。
- 补查 `tests/mobile-local-identity.test.ts` 为 **1 passed / 7 failed**：该旧套件仍调用已移除的 localDefaultAccountId/mobileLocalDefaultMetadata/localDefault，未提供新宿主 sealer/deviceName；未为测试恢复旧账号接口。日志 `/tmp/keeco-mobile-settings-native-identity.log`。这是现有身份迁移的未完成测试，不是本次 UI 已证明其迁移整体正确。

## 未验证边界

- 手机当前安装包未更新；未进行新版本 iPhone/iPad 安装或真机 UI 验收。
- 未验证真实远端连接/断开、历史数据升级、所有身份业务域和实际模型调用；已有总体迁移评审的未完成项继续有效。
