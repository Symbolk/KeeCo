# 手机首次使用检查与首页修复

## 修复

- 截图中的默认模型检查调用 `/api/v1/models/check`，此前手机桥接未映射该接口，返回不可用。补齐共享契约、iOS 调度与 Android 桥接及受信 `model.check`；未配置返回 empty，已配置经实际模型请求后判断 available/unavailable，同一账号同一候选的并发检查合并。模型调用沿用目录授权、凭据解析与已有连接模型通道，不由 UI 调供应商。
- 补齐首次设置链路的提供方目录发现、模型更新、实际 upstreamModelId 和 protocol 透传；默认模型保存改走已共享的 `/api/self/v1/models/default`。失败重试复用已创建的模型。检查的 30 秒业务超时由 35 秒桥接预算承载，原生两端同步；契约提升到 1.17。
- 重试按钮显示进行中，保留正在填写的内容。
- 手机首页无项目时直接显示“新建项目”，去掉重复的“创建第一个项目”和用途说明。有项目时继续正常列表显示，原创建弹窗与后端持久化保持一致。
- 移除手机输入框的 `voice:false`，恢复共享语音按钮。原生使用已有流式语音通道，首次状态与受信偏好返回均使用该宿主支持的 stream 模式，避免落入 Web Speech 默认分支。

## 已验证

- `tsc -b apps/mobile`、客户端 typecheck、修改的 TypeScript/前端文件 ESLint 通过。
- 手机封闭受信 bundle 与 iOS carrier 构建通过，模块图无 Node 内建、pg 或动态加载。
- `mobile-model-setup-real.mjs`：passed=true、cleaned=true。独立 SQLite 与临时随机 AES-GCM 密钥，真实模型通过既有授权网关；封闭 mobile bundle 内执行空默认、目录发现、模型创建、并发检查合并、默认保存、重试更新、重启恢复和停用提供方。两次真实 qwen 调用均 succeeded，均有一条计量回执。测试 HTTP 设施把专用验收地址转交本机授权 relay，未替换任何模型响应；这不等于物理手机网络验收。证据 `.local/mobile-model-setup-real/report.json`。
- 共享引导真实调用脚本通过，含保存网络失败后重试、重载和默认模型不可用恢复。证据 `.local/mobile-startup-ui-real/report.json`。
- 独立浏览器与数据库验证 320/390/1440px、深色、键盘、项目创建后返回首页及语音按钮可见。界面补充轮 `--ui-only` 没有模型调用，不替代上述真实模型验证。证据 `.local/mobile-home-fix-ui/`；截图已人工查看，项目正常显示，欢迎弹窗关闭后再截图。
- 项目、输入框与引导路径测试 3 文件 37 条；新桥接输入边界与默认模型序列化测试 2 文件 6 条通过。另有 SessionLayout 13 条、桥接契约 54 条通过。不使用模拟推理结果。
- iOS prepare 与 NativeTests 配置模拟器 build 成功（当前工作区源码、生成 UI 和 carrier）。构建不代表真机安装或语音采集通过。

## 边界

- Android 单测尝试因本机未配置 Android SDK 而未执行；不得记为通过。
- 未在用户截图中的 iPhone 安装或更新应用，未验收物理麦克风及真实 ASR 输入，也未发布安装包。
- 本次未变更日常运行配置、共享业务数据、模型配置或权限。所有新增验收实体位于临时 SQLite，结束后清理。
