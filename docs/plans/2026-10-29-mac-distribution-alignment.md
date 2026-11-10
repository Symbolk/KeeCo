# Mac 桌面渠道对齐

当前决策：Mac 完整版通过 DMG 分发和测试；iPhone/iPad 使用 TestFlight。
iOS-on-Mac 兼容应用不作为完整桌面版，不建设额外配对宿主。

## 架构与渠道边界

- 完整桌面复用 `apps/desktop` Electron 宿主、受管 Node 后端、共享前端与既有数据所有者。
- `scripts/release/desktop-build.mjs --distribution direct` 为默认直接分发路径。
- `mas-dev` / `mas` 构建与签名路径只保留为实验研究，不代表受支持发布渠道或验收完成。
- DMG 使用 Developer ID 签名与公证；不得用构建成功代替实际安装、权限、密钥库和更新验收。
- 不自动合并或复制 iPad 兼容版与 DMG 的数据，安装不构成数据迁移验收。
- 发布渠道不建立第二套会话、账号或业务执行权威。

## 验收边界

各平台分别验证安装、重启、系统能力、签名和数据保留，未验证项明确记录。
实际账号、证书、构建编号、服务器地址、操作步骤与验收原件属于本地内部资料，不进入 Git。
通用构建说明见 [桌面宿主](../../apps/desktop/README.md)。
