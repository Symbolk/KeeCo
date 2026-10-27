# 会议会话展示验收

后续修正：本记录描述第一轮展示调整。“自动整理请求不吸顶”的前端特例已撤回；新整理任务改为真实服务操作，见 [操作来源设计](../plans/2026-10-26-meeting-operation-origin-design.md)。不会通过隐藏用户消息修正来源错误。

2026-10-26。用户要求在不修改 Harness 的情况下，改善会议左侧对话与操作连续性。本轮仅调整共享会话组件与会议插件展示；之前会议修复已有的执行层改动保留，不能将整个工作区描述为没有 Harness 改动。本轮开始和结束核对 runs、tool-visibility、agent-runtime/service、meeting-task、会议 tools/service 的 SHA-256，均未变化。

## 路径变化

| 操作 | 改前 | 改后 |
| --- | --- | --- |
| 持续整理 | 工具过程与计划常驻展开，占据对话区 | 通过既有会议任务 runId 标识后台任务，过程与计划默认折叠；手动展开后在同一运行阶段保留选择 |
| 失败与授权 | 原有共享会话处理 | 保留共享处理，新失败自动展开，待确认授权强制可见 |
| 查看转写 | 最近两条完整转写与临时识别持续占据消息区 | 录音控制下显示两行当前字幕，全文通过原有展开入口查看；右侧原文继续可用 |
| 滚动到当前对话 | 自动整理请求也生成吸顶副本 | 只依据该任务权威 inputId 去掉吸顶副本，原始消息保留；用户其他消息仍按原规则吸顶 |
| 录音时输入 | 需核验更新是否干扰草稿 | 真实增量更新中未发送草稿保留，字幕区域高度保持稳定 |

不删除真实回答、原始消息、工具记录、Token 信息、产物和权限确认；不新增会议消息系统，也不改变任务执行和模型调用。普通会话沿用既有默认行为。

## 验证

- ProcessDisclosure、SessionTimeline、MeetingRecordPane、MeetingControls、SessionNavigation 共 128 项检查通过，覆盖手动折叠选择、新失败、授权显露、普通任务、完整原文和吸顶边界。前端类型检查与相关 ESLint 通过。
- 命令：`node --import tsx scripts/acceptance/meeting-real-desktop.mjs .local/meeting-left-real --conversation`。
- 独立 SQLite、附件、cookie、桌面宿主和钥匙串，现有授权入口实际调用 `sophnet/qwen3.7-max` 与 `fun-asr-realtime`。本轮 12 次真实模型调用、127162 tokens，录音 01:39；三段识别、会中增量整理、隐藏窗口继续采集、结束收尾、两段录音保存与回放、重载均通过。
- `report.conversation` 五项均为 true：键盘折叠、原文按需展开、草稿保留、字幕高度稳定、无自动提示吸顶。报告 `passed=true`、`cleaned=true`、`pageErrors=[]`。没有将输入焦点保持列为已通过断言。
- 证据：`.local/meeting-left-real/report.json`、`live.png`、`final.png`、`narrow.png`；390px 截图检查的是会议记录工作区。

音频为本地预录中文 WAV，通过真实桌面 getUserMedia 与 ASR 链路输入，没有伪造模型或识别输出。未占用物理麦克风；实际会议系统音频、长时会议和安装包仍不在本轮验收范围。预算未获批准与日期更正的事实保留，但模型仍可能在多个分类重复表达同一事实，本轮未修改模型整理策略。
