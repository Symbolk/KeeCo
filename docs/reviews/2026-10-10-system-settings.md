# 系统设置整理与样式冲突排查

## 改动

- 设置中的“协作”改为“任务偏好”，说明默认值用于新任务并自动保存；旧 `section=collaboration` 书签继续定位任务偏好。
- 删除独立渠道绑定页面组件、导航、首页快捷项和专用样式。旧 `/profile/channels` 回到设置主页，不再引导用户走独立绑定流程。Runtime 的 ctx.channel 与历史数据/API 未修改。
- 语音输入独立成页，采用识别方式、个人服务状态、服务提供方、配置字段和保存操作的统一布局。优先呈现个人配置，不再读取管理员 ASR 设置接口，避免将权限错误误判为服务可用。
- 个人语音服务支持读取重试、保存错误反馈、必填校验、供应商隔离和密钥保留。修改密钥时一并提交原有非敏感字段；可清空选填文本；供应商切换不沿用另一供应商的配置状态。

## 全局样式扫描结论

检查了客户端全部 CSS 中的原生输入、Ant 输入包装器、focus-visible、focus-within 规则，定位并处理两种公共冲突：

1. 系统外观的通用 focus-visible 规则与控件外层 focus-within 重叠。对已由外层提供焦点的设置搜索、桌面商店搜索、会话历史搜索、应用窗口搜索、工作空间搜索、主题 HEX 输入与文档缩放输入排除内层 outline。应用窗口和工作空间搜索补充外层焦点反馈。其余原生控件继续保留通用键盘焦点。
2. 应用主题给 Ant 的内部 input 和 affix wrapper 同时施加 focus shadow。共享主题仅给负责外观的外层绘制焦点；带独立搜索按钮的 UnifiedSearchInput 也不再给中间包装器重复加焦点。

这次进行了全局规则扫描和下列代表性页面验证，不表示每个业务页及所有状态都已逐一截图验收。

## 验证

- TypeScript 客户端检查及修改的 TS/TSX 文件 ESLint 通过。
- 103 项测试通过：语音配置 5 项，AppLayout、AdvancedSettings、UnifiedSearchInput、SettingsPage 共 62 项，路由 36 项。
- 语音测试覆盖更换密钥保留 AppID、供应商切换隔离、保存失败保持原模式、读取失败重试、清空选填文本同时保留密钥。
- 浏览器使用独立测试数据库中的临时 schema、独立附件目录、独立 cookie。个人账号跳过模型初始化即可进入设置；测试凭据为合成值，没有调用实际语音供应商。
- 设置搜索聚焦时内部 outline/box-shadow 为 none，外层为单层 inset 焦点；密码框内部无焦点阴影，外层保留焦点。
- 模式切换、保存语音配置、刷新回读和密钥掩码验证通过。390px 窄屏 documentWidth=390、表单 scrollWidth=clientWidth=350，无横向溢出；桌面明暗主题均已检查。
- 浏览器已退出临时账号并关闭，两个验收 schema（含首次代理流断开后的清理）、临时附件目录与临时启动脚本已清理。
- 8080 页面包含 `@vite/client` 与 `/app/main.tsx`，`/health/ready` 返回 ready=true。开发进程继续通过当前工作区 scripts/dev.ts 运行，没有切换到发布快照。

## 截图

- [桌面与搜索焦点](assets/2026-10-10-settings-voice.jpg)
- [窄屏](assets/2026-10-10-settings-voice-mobile.jpg)
- [暗色主题](assets/2026-10-10-settings-voice-dark.jpg)
