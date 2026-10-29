# Mac 桌面渠道对齐

2026-10-29 最新用户决策：**Mac 完整版改用 DMG 测试；iPhone/iPad 继续使用 TestFlight。**

此前尝试让 Mac TestFlight 完整对齐 DMG；真实沙盒终端验收发现作业控制与 Ctrl+C 受限后，用户选择 DMG。该决定取代下方的双渠道交付计划，不建设额外配对宿主，不继续创建 Mac 商店分发签名或上传 macOS TestFlight。

## 当前执行

- Apple silicon Mac `0.0.18-beta` 已完成 Developer ID 签名、Apple 公证（`Accepted`）、实际 DMG 挂载复制安装与隔离启动/重启验收，并于 2026-10-29 发布。公开下载、完整 SHA-256、Range 和客户端下载目录均已核验；[安装包](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.18-beta/KeeCo-0.0.18-beta-mac-arm64.dmg)及[安装说明与验收边界](https://testplatform.tlaic.ac.cn/downloads/desktop/v0.0.18-beta/INSTALL.md)。Intel Mac、Windows 保持原版本；未逐项重测外部智能体、会议或系统日历权限。
- Mac 使用 `apps/desktop` 完整宿主及默认 `--distribution direct` 构建；Developer ID、公证、安装验收与公共下载目录按既有 DMG 流程执行。
- iPhone/iPad 沿用共享移动端；首页无 overview 时的底部输入布局已修复，七种实际原生窗口尺寸验收通过；`0.0.17 (19)` 已上传并获 Apple 处理，加入原 `KeeCo Internal` 组，界面确认“正在测试”。实体设备升级后的视觉验收仍未由本任务操作验证。
- 已在 Apple 的 `KeeCo Internal` 测试组停用“在搭载 Apple 芯片的 Mac 上测试 iPhone 和 iPad App”，页面确认“不提供”。iPhone/iPad 测试员和已有构建保留。
- 已有 MAS 开发签名、书签适配与诊断证据保留为实验研究；它们不代表支持的发布渠道。已清理本任务三个 MAS 实验包的可重建 inputs/staging/release，保留构建元数据及独立验收报告；下方应用路径是历史验收位置。未撤销已批准的证书或描述文件。
- 直接分发也复用 `mac-code-sign.cjs` 的实际 Mach-O 签名筛选与框架符号链接去重，避免逐字体及语言资源重复签名；严格递归校验、公证与 Gatekeeper 验收保留。
- 不自动合并或复制 iPad 兼容版与 DMG 的数据；安装 DMG 不构成数据迁移验收。

## 历史方案与研究证据（已被上述分发决策替代）

## 决策

Mac 两个渠道复用 `apps/desktop` Electron 宿主、受管 Node 24 后端、共享前端及同一业务所有者。`apps/mobile/ios` 继续负责 iPhone/iPad；其 iOS-on-Mac 兼容安装不作为完整 Mac 桌面版的验收对象。不能通过在移动身份投影中删除 `homeOverview` 或其他不可用标记来冒充桌面能力。

桌面 bundle ID 沿用 `apps/desktop/electron-builder.yml` 的 `com.keeco.desktop`。现有 iOS bundle ID `ac.cn.tlaic.keeco` 与描述文件不能签名桌面版本。Apple 后台 App 记录、macOS App ID、证书与描述文件必须核验，不能把已有 iOS TestFlight 组当作 macOS 发布完成。

两个渠道允许存在真实分发机制差异：DMG 使用 Developer ID/公证与既有更新渠道；Mac 商店/TestFlight 使用 Electron MAS、App Sandbox、macOS 描述文件和 Apple 更新。两者不建立第二套会话或账号系统。商店应用不得提示用户下载 DMG 来执行原地更新。

## 当前实现

- `scripts/release/desktop-build.mjs --distribution direct` 保留默认 DMG/EXE 行为。
- `--distribution mas-dev` 与 `mas` 复用相同编译、资源组装和产物校验，分别准备本机沙盒验收包与 Apple 分发包；不上传。
- Mac 商店入口要求数字版本、独立构建号、精确匹配桌面 bundle ID 的 macOS 描述文件、未过期的签名证书/私钥；本机验收要求当前 Mac 在描述文件内，分发要求 Mac Installer Distribution 签名。iOS 描述文件、错误平台、错误渠道和 DMG 更新源在构建前拒绝。
- 商店签名区分主应用与继承沙盒的后端/日历子进程，签名后核验 App Sandbox；不使用 DMG 的宽松库验证 entitlement 作为商店权限。
- `process.mas` 由可信桌面进程决定更新方式，renderer 不能切换分发渠道。
- Mac 商店签名通过实际 Mach-O 格式识别可执行代码，去重框架符号链接；字体、图片等静态资源由外层应用签名封装。签名后继续执行严格递归校验，不按文件扩展名豁免可执行文件。
- MAS 项目/数据目录选择器取得安全作用域书签，由桌面宿主通过系统钥匙串加密后原子保存；启动受管后端前恢复访问，后端退出后释放。书签不进入前端、HTTP 或日志；DMG 不启用此适配。

## 尚未完成的交付门槛

以下项目必须在实际签名的 MAS development 包中完成，不能用普通 Electron 或 iPad 的测试替代：

1. 主进程、受管 Node、SQLite、钥匙串、私有控制 socket、回环 API 的实际启动和重启。
2. 用户选择项目目录/数据目录后的安全作用域书签保存、重启恢复、撤销恢复，以及运行中的后端/工具子进程获得所需的显式授权。项目目录读写与重启恢复已通过实际签名包验证；自定义数据目录、真实 OS 撤销/移动后的恢复仍需验收。
3. 终端和外部智能体的发现、正式接口调用、取消、恢复及授权。App Sandbox 不得被绕过；不能为“对齐”提供全面文件访问或读取其他应用私有凭据。对端未授权资源仍按现有规则拒绝。
4. 系统日历、麦克风、会议录音/系统音频、通知与权限恢复。必要 OS 权限由用户授予。
5. 新首页的真实待办读写、日程、审批和任务恢复；共用文件编辑、Git 与会话上下文。
6. DMG 与商店容器数据路径的差异须向用户提供明确的认领/迁移路径，保留账号 ID、资源引用和解密所需钥匙串；不自动复制或合并日常数据库。
7. 独立 SQLite、附件目录、cookie、Electron 用户目录与钥匙串完成验收及清理。模型场景只能通过真实已授权网关验证。
8. Apple 上传处理、测试组分配及 Mac TestFlight 实际安装升级。完整桌面版通过前，不删除旧安装包、修改用户现有测试组或宣称两个渠道已一致。

当前完成渠道接入与开发签名配置，不代表上述门槛已通过。2026-10-29 用户确认后，在团队 `TW5Z6F3T53` 注册 `com.keeco.desktop`，登记当前 Mac，复用现有 Apple Development 证书创建 `KeeCo Desktop Mac Development` 描述文件（仅 1 台 Mac，有效期至 2027-10-29）。本机已核验证书私钥、App ID 与 Provisioning UDID 匹配；描述文件安装于 Xcode 用户描述文件目录。未修改已有 iOS App ID、描述文件或测试组。Mac App Store distribution 描述文件与 Mac Installer Distribution 签名仍未配置。

## 本地验证

- 桌面构建、签名预检与更新相关 5 个测试文件共 22 项通过；新增实际 Mach-O/符号链接/静态文件签名筛选测试 1 项通过。包含使用已安装 electron-builder 的配置 schema、包内路径与继承权限解析，以及 Apple silicon Provisioning UDID 与 Hardware UUID 的区分。
- 更新界面 7 项测试通过；Apple 渠道无 DMG 下载或安装入口。
- `tsc -b apps/desktop`、新增脚本语法检查、权限 plist 校验及相关 ESLint 检查通过。
- 实际传入本机 iOS 描述文件时，在创建构建目录前拒绝，未降级为未签名构建。
- 已生成并运行 `0.0.17 (19)` MAS development 包：`.local/desktop-release/0.0.17/darwin-arm64-mas-dev-19-code-sign/release/mas-dev-arm64/KeeCo.app`。应用、受管 Node 和日历程序通过严格签名与沙盒 entitlement 检查。旧的逐静态文件签名构建已取消，不能作为交付包使用。
- 实际签名包隔离验收通过：首次启动默认账号与 SQLite、系统钥匙串、包内前端资源、认证后的设置与插件目录、正常退出清理后端、重启后账号 ID 与设置保持。报告 `.local/mac-store-acceptance-20261029/report.json` 的 `cleaned`、`keychainCleaned` 均为 true。
- 原生窗口人工观察确认共享新首页已显示“接下来”“等你处理”，输入框位于底部；此观察未验证模型发送、日历授权或外部智能体。
- 文件验收先复现：原生选择、创建项目和编辑成功，宿主及后端重启后文件读取 HTTP 500。加入书签适配后，新签名包 `.local/desktop-release/0.0.17/darwin-arm64-mas-dev-19-bookmarks/release/mas-dev-arm64/KeeCo.app` 在同样路径下通过重启前后读取（HTTP 200）及重启后原生编辑器保存，磁盘内容核对一致。证据在 `.local/mac-store-bookmarks-20261029/`；只使用独立验收库和自建临时文件夹。
- 书签存储及生命周期 3 项测试通过：并发原子保存、加密存储、权限续期与释放、无效授权隔离、加密不可用与损坏文件拒绝；这类测试不冒充 OS 授权验收。
- 终端实测发现环境接口可列出 shell，但创建请求失败。诊断签名包 `.local/desktop-release/0.0.17/darwin-arm64-mas-dev-19-terminal/release/mas-dev-arm64/KeeCo.app` 的真实后端日志定位为 `node-pty` 的 `posix_spawnp failed.`；独立、同团队签名及同沙盒 entitlement 的原生复现进一步定位到 `tcsetattr(slave, TCSANOW, termp)` 返回 `EPERM`。创建 PTY、打开从端、原生辅助程序运行非交互 shell 均可通过，不能泛称 macOS 不支持 PTY，也不能仅调整签名或 chmod 就宣称修复。证据 `.local/mac-store-pty-diagnostic/native-stage-result.txt`；诊断修改只在隔离构建目录，未修改项目依赖。未扩大设备权限、停用沙盒或使用私有 entitlement。交互终端及外部智能体仍是交付阻塞项。
- 文件修复包和终端诊断包各自完成隔离运行后的退出、重启及清理，报告 `cleaned`、`keychainCleaned` 均为 true。此前超过三分钟的选择器等待会令控制请求超时；现已把该错误转换为可恢复的 503 和关闭系统窗口后重试的提示，保留原创建表单。隔离项目目录回归 16 项通过，含超时不创建项目及重试恢复。
- 进一步验证把 `node-pty` 的初始化操作改至主端：shell 可以启动，但 `zsh` 作业控制、`stty` 与 Ctrl+C 仍失败，不能作为完整终端修复。`.local/mac-store-pty-master/result.txt` 保留实际失败输出；此实验只在临时诊断源中进行，未修改生产依赖或权限。
- 实际 MAS 签名包通过真实模型会话与完整宿主重启后的回答恢复。复用既有 `openConnectedCodingModel` 授权网关适配，日常库只读，提供方秘密未复制到验收库；隔离库只保存临时回环转发凭据。成功会话调用返回 7,279 token 与 1 条计量回执；另一个自动请求中断且无 token 回执，不计成功。报告 `.local/mac-store-model-20261029/real-model-report.json`，对应宿主报告负责确认清理。
- 未上传 TestFlight，未改写日常数据库。开发包和真实模型通过不代表终端、外部智能体与 Apple 分发已经完成。

## 独立宿主备选方案（用户未采用）

现有证据不支持单独安装一个沙盒 TestFlight 包即可获得 DMG 的完整终端能力。用户已选择 Mac 完整版使用 DMG，独立宿主与配对方案不进入实施范围。非交互命令运行不能冒充完整终端；不得通过私有权限或退出沙盒来宣称通过 MAS 验收。

## 历史实验构建入口（不用于当前发布）

```sh
# 先使用属于 com.keeco.desktop 且包含当前 Mac 的 development 描述文件。
node scripts/release/desktop-build.mjs --platform darwin --arch arm64 \
  --version 0.0.17 --distribution mas-dev --build-number 19 \
  --provisioning-profile /absolute/mac-development.provisionprofile

# 完成上述验收后再准备分发包；示例构建号不表示已获 Apple 接收。
node scripts/release/desktop-build.mjs --platform darwin --arch arm64 \
  --version 0.0.17 --distribution mas --build-number 19 \
  --provisioning-profile /absolute/mac-app-store.provisionprofile
```

## 依据

- [Electron Mac App Store 指南](https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide)：MAS 构建、App Sandbox、主进程/子进程签名、文件与网络 entitlement，以及 Apple 渠道的更新限制。
- [Apple：在 Mac 上测试 iPhone/iPad 应用](https://developer.apple.com/help/app-store-connect/test-a-beta-version/test-iphone-and-ipad-apps-on-macs-with-apple-silicon/)：现有 iOS-on-Mac TestFlight 开关属于测试组配置，不等于原生桌面能力。
