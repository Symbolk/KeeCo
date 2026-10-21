# 个人本地语音输入验收

## 实现

个人本地组合已挂载 ASR 偏好 HTTP 接口与流式 WebSocket，不再把 ASR 标记为未装配（没有宿主密钥通道时仍不可用）。SQLite 配置以认证后的统一 accountId 为键，AES-GCM 配置密文绑定账号和供应商。没有企业配置回退；供应商凭据只由用户自行提供。

共享 WebSocket 分发器按路径选择语音或浏览器协作协议。Origin、会话验证在升级前执行；已撤销会话的活动语音连接会关闭。音频写入和 stop 串行执行，限制积压；拨号完成前页面断开时回收上游。设置保存通知已挂载的输入框刷新；语音轻点/长按不会清空已有草稿；停止后等待最终转写结果，并显示等待状态。

## 已完成的隔离验收

- SQLite：独立临时目录、附件和 cookie；真实组合启动、默认 stream、API 密钥脱敏、密文落盘、AAD 篡改拒绝、重启后配置保留、更换供应商不继承旧密钥、密钥库锁定拒绝读取。
- HTTP/WS：未登录、外部 Origin、缺少写入 Origin 与管理接口拒绝；非法配置格式拒绝；真实 WebSocket 音频传递、最终文字、ended、注销撤销。供应商为确定性协议服务器。
- 原 ASR PostgreSQL 回归改为每例新建独立 TEST 临时 schema，并在 finally 清理，避免旧共享测试 schema 的迁移版本差异。
- Electron：独立 KeeCo Acceptance 宿主，通过真实设置 UI 保存配置；合成中文音频经 getUserMedia、AudioWorklet 与本地 ASR relay，收到部分和最终结果，保留“原有草稿：”；停止后延迟 2.5 秒返回的最终结果没有丢失。报告确认 `passed: true`、`cleaned: true`。

会议联调时补充了非静音采样断言，发现此前假麦克风因 Electron 音频沙箱无法读取临时 WAV 而输出静音；此前结果只证明协议及回填流程。现仅在隔离测试进程调整 AudioServiceSandbox 参数并重跑普通语音与会议验收。普通语音本轮实际传入 13,994 字节 PCM，其中 12,390 字节非零；新报告确认通过和清理。该检查验证采集链路包含信号，不证明模拟服务器具备语音识别能力。

证据：`.local/personal-local-asr/report.json`、`transcribed.png`、`backend-tests.log`、`frontend-tests.log`。

相关回归结果：后端 56 项、前端 71 项全部通过，包含连接就绪前取消与重复停止后保留延迟最终转写；服务端构建、客户端与工具类型检查及改动文件 lint 通过。8080 页面源码已包含新交互，日常桌面与后端进程工作目录仍是当前 KeeCo 工作区，认证模式为 local-default。

## 真实服务与平台边界

真实供应商验收入口已提供：`node scripts/acceptance/personal-local-asr.mjs --real`。用户选择阿里云百炼 Paraformer；此前等待期间未保存凭据，环境已超时清理。用户随后明确选择先完成无需真实凭据的隔离验收，本轮不再等待或请求密钥，真实服务不能计为通过。

协议模拟不证明供应商识别质量。合成音频通过 Chromium 假麦克风输入，操作系统首次授权、拒绝后恢复、物理麦克风，以及 DMG/EXE 安装与其他操作系统均未由本次脚本验收。未发布新安装包。
