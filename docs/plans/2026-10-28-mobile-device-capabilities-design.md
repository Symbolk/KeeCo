# 手机系统能力

本轮实现用户确认的相册选取、图片保存、短信编写，并补齐联系人号码选择、日历查询与新建、文件选取与导出、文本分享、复制、拨号和 HTTPS 网页打开。天气按用户后续要求暂时忽略。复用同一会话、附件、账号和工具授权系统；不增加手机业务空间。

## 边界与路径

- 会话“＋”直接选择照片或视频；原生系统选择器只交付一个用户选中的文件，最大 16 MB，导入现有附件所有者。返回原草稿，不重复上传、不更换附件 ID。
- 图片预览使用共享文件操作组件保存到相册。输入是附件 ID，受信运行时读取已授权字节；不接收文件路径或任意下载地址。
- 短信工具填入收件人和正文，打开系统编辑器，由用户发送。不读取、监听或后台发送短信；Android 只能报告打开，iOS 回调也不证明送达。
- 分享打开系统界面；复制、拨号、网页打开和图片保存由原生确认界面承接操作。剪贴板只写，不读；拨号不直接呼叫；网页限无凭据 HTTPS URL。
- 智能体工具经过现有 CapabilityPermissions、会话权限和调用审计。等待期间继续校验授权，取消时释放系统操作。原生前台检查和确认同时约束 UI 发起的调用。

## 实现

`mobile-device` 是共享闭合契约。`device.start/poll/cancel` 采用短请求，避免系统选择界面等待超出普通桥接 deadline。任务 ID 由受信 TS 所有者分配 UUID v7，绑定账号；原生仅使用进程内递增句柄。结果保留至调用方确认或五分钟到期，重复轮询不重复导入。

Android 使用系统 Photo Picker（AndroidX 提供兼容回退）、短信/分享 Intent、剪贴板和 MediaStore。当前相册写入支持 Android 10 及以后，低版本不公布此动作。iOS 使用 PHPicker、PhotoKit add-only、MessageUI、UIActivityViewController 与 UIPasteboard。不申请整个照片库读取权限。联系人使用系统选择器，不申请全量通讯录读取权限。日历查询按需申请系统读取权限（iOS 17+ 为 full access），仅返回指定31天内最多100条日程的标题、时间与地点；超量明确标记 truncated。新建日程仍由系统编辑器确认，Android 仅报告打开，iOS 以保存回调报告完成。iOS 15/16 新建日程受旧 EventKit 授权要求约束。文件读取和导出通过系统文档选择器，不获得全盘访问权，复用16MB附件限制。

## 验证要求

先完成实现与静态检查，再集中执行类型检查、便携包构建、原生编译和相关测试。所有 SQLite 与附件测试使用临时目录并清理；协议测试不使用模型、不冒充原生操作。涉及模型调度的端到端验证只能走真实模型网关。短信、实际相册权限及系统 UI 必须分别记录真机验收状态；编译通过不代表真机通过。位置、天气和后台短信不属于本轮实现范围。

## 平台依据

- [Apple EventKit iOS 17 变更](https://developer.apple.com/documentation/technotes/tn3153-adopting-api-changes-for-eventkit-in-ios-macos-and-watchos)：新建事件使用系统编辑器；读取事件单独请求 full access。
- [Android 常用 Intent](https://developer.android.com/guide/components/intents-common)：联系人号码选择使用临时单项 URI 授权，短信与日历新建交给系统应用。

Android 取消会释放 KeeCo 任务并拒绝迟到结果，不能强制关闭已经打开的其他应用界面。文件选择成功也不代表所有格式都已完成文本提取或模型分析。
