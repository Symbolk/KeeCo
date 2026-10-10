# 系统设置与个人中心入口调整

## 变更

- 删除系统设置首页及概览组件、样式，默认进入外观。旧 `section=home`、`section=overview` 和未知分类回退到外观；最小化卡片同步显示外观。
- 账号与安全、高级设置、关于统一使用 820px 内容上限、标题说明、分组间距、主题色与行内操作。账号页支持完整用户 ID 换行、密码表单展开与取消、工作身份和退出登录；窄屏身份卡片将状态放到独立行。
- 高级设置用原生单选项呈现排队处理和立即追加，支持键盘切换。明确偏好仅保存在当前账号的当前设备；保留原有处理逻辑。
- 关于页统一产品标识、文档和更新入口；构建提供版本时显示版本号。
- 桌面头像和底栏个人中心共用应用目录中的 `/profile` 入口，打开个人中心窗口。账号与安全仍作为系统设置的一部分。
- 共享设置组件支持内容自带标题，避免搜索匹配到这些页面时重复显示标题。移除了废弃的概览和账号样式。

## 验证

- 6 个相关测试文件共 149 项通过：AppLayout、DesktopHome、AccountWorkContexts、AdvancedSettings、DesktopWorkspace、ApplicationsWindow。
- 客户端 TypeScript、修改的生产 TSX 文件 ESLint、`git diff --check` 通过。
- 独立测试数据库的临时 schema `projects_browser_1f274d05e254e176`、独立附件目录、专用 cookie；使用 4327 API + 当前 5173 Vite 进行浏览器验证，未写日常共享库。
- 浏览器实际点击桌面个人中心后进入 `/profile` 的个人中心窗口，呈现用量、账单、模型接入及 API Keys 菜单。
- 检查账号、关于和高级设置的明亮布局；高级设置暗色与键盘切换；账号和高级设置 390px 窄屏布局。账号页页面宽度为 390px，无横向溢出。
- 测试账号已退出、临时页面关闭、浏览器尺寸恢复；临时 schema 和附件目录均已验证删除。
- 8080 返回 Vite 页面和修改后的设置、桌面源码，`/health/ready` 为 ready；4310 API 和 5173 前端工作目录仍为当前工作区。

## 截图

- [账号与安全](assets/2026-10-10-settings-account.jpg)
- [高级设置](assets/2026-10-10-settings-advanced.jpg)
- [关于](assets/2026-10-10-settings-about.jpg)
- [高级设置暗色](assets/2026-10-10-settings-advanced-dark.jpg)
- [账号窄屏](assets/2026-10-10-settings-account-mobile.jpg)
- [个人中心入口](assets/2026-10-10-personal-center-navigation.jpg)
