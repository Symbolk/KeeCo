# 手机设置、会议和语音入口修复

## 用户路径与改动

- 设置详情原先顶部固定显示“设置”，正文再次出现大标题。现在紧凑布局顶部根据当前路由显示“会话偏好”“记忆”“设备”等标题，正文取消重复标题；桌面布局保留自己的标题。
- 个人记忆原先先展示五类范围和多项工具，空白页也堆叠操作。现在只展示实际存在的范围和当前请求的范围；空状态直接添加记忆，已有内容可直接编辑。历史、召回、整理和刷新收进“更多操作”；范围多时手机使用选择器，避免横向挤压。权限、只读状态和保存失败仍保留。
- 设备页原先在原生手机请求没有实现的网页登录设备接口，账号连接读取失败还会挡住整个设备页。现在手机不挂载网页登录设备查询，本机设备连接独立加载，账号问题在自己的区域呈现；扫描、连接、刷新集中在设备列表入口。
- 从麦克风菜单进入会议时，共享组件会请求 `POST /api/v1/sessions`，原生适配器此前没有对应映射。现在通过既有 `session.create` 进入受信宿主与共享 SQLite 存储，保留项目授权、后端 UUID v7、重复请求幂等及冲突拒绝。
- 录音格式不再只尝试 WebM，增加实际编码器支持检测及 MP4/AAC、Ogg 选择，会议附件扩展名随真实 Blob 类型保存。麦克风菜单及错误弹窗可直接打开语音设置，保留会话草稿；手机权限错误指向系统的 KeeCo 权限设置。

## 实际验证

1. 共享前端定向回归：8 文件、107 项通过。原生桥接与真实 SQLite 会话入口：2 文件、64 项通过，包括重复创建、重启恢复、请求变化冲突和项目访问拒绝。这些回归不调用或模拟模型。
2. 前端 TypeScript 检查、contracts/mobile TypeScript 构建、iOS NativeTests 编译通过。
3. `scripts/acceptance/mobile-feedback.mjs` 使用 Chromium 与 WebKit、独立 SQLite/附件/cookie，实际新增记忆、保存、刷新恢复、打开历史并通过 Escape 关闭，检查单标题以及 320/390/1280px 无横向溢出。报告 `passed=true`、`cleaned=true`、`pageErrors=[]`，证据在 `.local/mobile-feedback-browser/`。没有拦截业务 API 或模型调用。
4. iOS 26.5 独立模拟器的 `testPhoneSettingsAndMicrophoneAvailability` 通过：真实 WKWebView 的安全上下文、getUserMedia、AudioContext、AudioWorklet 与 MediaRecorder 存在，设备页单标题且不出现不支持的登录设备查询；实际从麦克风菜单进入会议并创建会话。日志 `.local/mobile-feedback-ios-ui.log`。
5. `testAuthorizedRealAudioMeeting` 通过：在独立 iOS 受信运行时向真实 `fun-asr-realtime` 发送 403264 字节 PCM，收到 partial/final，保存会议转写与音频，实际调用 `sophnet/DeepSeek-V4-Flash` 整理会议，再重启读取结果。5 次实际模型请求成功，各有计量回执。证据 `.local/mobile-feedback-real-asr-progress.json`、`.local/mobile-feedback-ios-real-audio.json` 和对应日志。测试音频是合成的公开测试语句，ASR 和模型响应均为真实返回；识别中出现“绘画事件”等同音误识别，未替换或伪造转写。

## 边界与清理

### 标题下方间距补修

用户指出首轮截图仍有过大空白。实际浏览器测得，设置容器 24px 顶部内边距叠加资源组件 16px 内边距，形成 40px 留白；资源组件的窄屏选择器覆盖了设置布局的零内边距。现由共享设置布局消除重复内边距，手机详情顶部保留 12px；记忆操作区到正文的间距由 24px 收至 8px，移除被覆盖的重复规则。Chromium/WebKit 在 320/390px 均实测为 12px 和 8px，1280px、空态、保存重开和历史关闭路径通过。改前/改后证据分别位于 `.local/mobile-feedback-spacing-before/` 和 `.local/mobile-feedback-spacing-after/`，两份报告均通过并清理隔离数据，无页面错误。

- 模拟器能力检查、真实音频输入转写不等于物理 iPhone 麦克风采集验收；真机首次授权、拒绝后恢复、蓝牙、锁屏及后台录音仍待验证。没有宣称修复后已覆盖这些场景。
- 语音仍需要有效的已配置服务；没有替用户设置默认模型、复制供应商凭据或修改日常模型配置。
- 本轮没有发布新的 TestFlight 包，也没有完成实际手机间配对、复杂网络及安装升级验收。
- 浏览器临时数据库、附件、cookie 已清理。自有 iOS 模拟器已删除，真实语音中继已停止，其临时令牌配置及 TLS 私钥/证书已删除；日志和截图保留。不操作其他任务的模拟器或日常业务数据。
