# 考拉形象替换

- 用户选定毛绒考拉图二及原版 Logo 修正版；本轮替换桌面浮窗和主应用中的助手形象，产品入口、设置、通知与新建会话默认文案统一为“考拉”（Koala）。既有会话身份、权限和历史数据不迁移。
- 透明素材：`public/companion/koala-v1.png`。共享组件 `CompanionAvatar` 使用该素材，并独立叠加项目原始 `public/logo-mark.svg`；生成图片不包含胸前徽章，避免重新绘制 Logo。
- 浮窗形象显示尺寸 132×132 CSS px，收起窗口 336×156 DIP，展开 440×424 DIP；小屏仍按工作区钳制。脸部点击、身体区域原生拖动、方向键移动沿用宿主能力。
- 原有会话数、日程、待办与主应用跳转保留；执行时形象轻微呼吸、左耳蓝色灯效，邻近日程与待确认使用右耳暖色灯效，新增待办提示保留。免打扰与减少动态效果停止动画。
- 当前使用选定稿的坐姿素材；没有宣称实现图稿中全部挥手、眨眼姿势。

## 生成素材

使用内置 `image_gen`，`transparent_background:true`，生成后复制到项目，不修改原图。

参考：`/Users/zhpeng/.codex/generated_images/01a17689-d219-7700-b335-abc82b56d0e9/exec-33a0f379-dc04-4e60-b1c1-0e9b09d3f472.png`。
原始输出：`/Users/zhpeng/.codex/generated_images/01a17689-d219-7700-b335-abc82b56d0e9/exec-ca65a1f7-08f7-4eae-be98-6f13e543a1a6.png`。

生成提示词：

> Extract and faithfully recreate ONLY the large central seated fluffy koala hero from the reference as ONE production-ready transparent PNG sprite for a desktop companion. Keep exactly its face, small dark vertical capsule eyes with tiny highlights, big oval nose, small smile, very large fluffy round ears, warm silver-gray/ivory fur, blue glow inside left ear and soft violet glow inside right ear, paws touching at belly, short body and seated feet. Crucial: REMOVE the chest badge entirely and reconstruct natural clean ivory chest fur underneath. The real vector brand badge will be composited by the application later, do not generate ANY logo, mark, accessory or label. No backdrop, no floor, no ground shadow, no checkerboard pattern, no text, no other poses, no design-sheet fragments, no surrounding objects. GENUINE ALPHA TRANSPARENCY around the complete character including fine fur edges. Canvas 1024x1024 square, front view, character centered, entirety of both ears and feet visible, soft fur edge bounded within 5% margin on each side. Character should occupy approximately x=5%..95%, y=7%..93%, not cropped. Uniform high-quality delicate plush detail, preserve approved proportions precisely. Do not add antenna, robot shell, clothing, eyebrows or extra limbs. This is a direct reusable cutout of the selected character, not a redesign.

## 验证

- 服务端与桌面编译、客户端类型检查通过；定向 ESLint、格式和 diff 空白检查通过。
- 相关前端 5 个文件 15 项、宿主与通知 3 个文件 20 项通过。
- 原生隔离验收最终 20 项通过，`passed:true, cleaned:true`；覆盖真实透明通道、原始 Logo 资源、执行与日程并存动效、状态文字、草稿、工具审批、主应用联动、免打扰、深色、窄屏与宿主重启恢复。业务使用独立 SQLite、附件、cookie 和确定性模型 fixture，不写日常库。
- 首轮视觉发现免打扰标签与脚部重叠、徽章略低；标签移入状态区、徽章上移后重新跑原生验收并复核。证据：`.local/companion-window/robot.png`、`signals.png`、`dark.png`、`narrow.png`。
- 当前本地由 `scripts/dev.ts` 管理的工作区宿主自动加载新代码，8080 健康检查仍为 SQLite ready。本轮未重新打包、提交或部署公开安装包。

## 2026-10-26 鼠标拖拽与可见动效修复

用户反馈现有考拉没有变化、动效与拖拽无效。本轮沿用选定素材修复交互，不把整张图片的动画宣称为眨眼或挥手帧动画。

- 改前只有身体下方小区域使用原生拖动，拖完还会吸回左右边缘；改后整只考拉支持 Pointer Capture，屏幕坐标经受限宿主 IPC 移动窗口，松手保留实际位置。5px 阈值区分点击与拖动，拖动后的点击不展开面板；取消恢复起点，保存失败显示原有错误并恢复已保存位置。
- 改前仅任务执行时轻微缩放；改后待机轻晃、悬停摆动、拖动提起，执行时呼吸更明显。状态灯仍对应真实状态，免打扰和减少动态效果停止动画。
- 展开/收起以考拉所在右下角为锚点，避免跨屏幕中线后位置发生变化；保留显示工作区边界约束与方向键操作。
- 浮窗只消费已接管会话，使用原执行状态接口的 `includeNative=0` 选项，不再等待无关原生应用扫描。默认调用保持原有行为，身份和资源成员校验保持不变；隔离测试覆盖扫描失败时浮窗状态可读及未登录拒绝。
- 验收新增实际鼠标事件从头部拖动、松手不展开、原生窗口停留、无任务时画面变化及位置重启恢复。验收继续使用临时 SQLite、附件、cookie 与确定性模型；没有向日常库写入测试业务数据。

### 后续用户修正：移除展开面板

用户在本轮截图中明确不需要考拉展开后的独立输入面板。本节取代以上涉及浮窗展开、独立输入和权限折叠区的交互描述。

- 浮窗保持 336×156 的轻量状态形态，点击或 Enter 打开主应用的同一个考拉会话。移除展开/收起命令、展开状态、独立输入、会话连接与权限表单组件及失效样式。
- 输入、审批、任务结果统一由原主会话处理；没有自动创建新账号、资源或另一套会话。浮窗启动本身不创建考拉会话。
- 执行中会话、日程和待办各自直接进入主应用中的相应内容。免打扰和隐藏继续使用设置页，托盘可恢复显示。
- 新增主窗口发起任务时浮窗状态跟随、鼠标/键盘重复进入相同会话、无独立输入面板、旧展开命令拒绝及重启位置恢复的隔离验收。状态接口的查询参数通过共享 API 客户端的 `query` 选项传入，避免客户端拒绝内嵌查询字符串。

### 最终验证

- 重复打开时先通过原 `personalCompanionApi.ensure` 解析后端权威会话 ID，再让宿主打开 `/session/<id>`，避免重复进入中转页偶发停留。只在用户点击时执行，失败显示可重试状态，调用期间防止重复提交。
- 最终隔离桌面报告：`.local/companion-compact-final3/report.json`，13 项检查通过，`passed=true`、`cleaned=true`。截图：`working.png`、`signals.png`、`narrow.png` 与待机序列 `idle-0.png` 至 `idle-3.png`。
- 定向客户端 4 文件 12 项、宿主及状态接口 3 文件 16 项通过。API/桌面编译、最终客户端类型检查、修改文件定向 ESLint、格式及 diff 空白检查通过。
- 执行过全仓 `npm run check`，在既有其他文件 lint 错误处停止，未宣称全仓检查通过。当前开发宿主继续由 `scripts/dev.ts` 运行本工作区，8080 返回当前 Vite 源码，`/health/ready` 为 SQLite ready；没有打包、发布或提交。

## 状态悬停与原生右键菜单

- 状态卡片默认隐藏；进入考拉后显示，移到卡片仍可点击，离开整个区域后收起。键盘聚焦提供同等访问，Escape 收起并回到考拉。拖动及菜单打开时隐藏卡片。
- 用户反馈网页下拉菜单在小窗口中裁切并出现滚动条后，已删除网页菜单，改用 Electron `Menu.popup`。系统负责菜单尺寸、边界和键盘选择，不扩大浮窗、不引入 DOM 菜单或额外滚动容器。
- 四项控制：打开会话、开启/关闭免打扰、考拉设置、隐藏考拉。Shift+F10 / ContextMenu 键也可打开。选择结果复用原会话解析和宿主保存路径；关闭菜单不更改设置，隐藏后仍可从托盘或设置恢复。
- 新增独立 `showCompanionMenu` IPC，只允许同源考拉窗口调用，菜单条目由受信宿主固定构造。不会接受任意菜单、命令或资源路径。
- 宿主测试覆盖四项菜单、当前免打扰状态、取消、窗口尺寸不变与退出清理；前端测试覆盖默认隐藏、跨到卡片、原生菜单选择、键盘打开、关闭恢复焦点及原会话操作。自动隔离验收使用真实 Electron Menu 构造和宿主 IPC，但以受控 popup 回调检查动作，不将回调检查等同于系统菜单显示或鼠标逐项点击验收。

- 实际原生菜单首轮打开及关闭得到 `menu-will-show`、`menu-will-close` 和 callback；自动脚本直接调用条目回调后再次弹出时未获得原生显示/关闭事件。因此将原生跟踪与确定性动作验收分开，尚未完成 OS 菜单连续鼠标操作验收，不将其记录为通过。
- 最终动作/界面隔离报告：`.local/companion-hover-menu-actions-verified/report.json`，15 项通过，`passed=true`、`cleaned=true`；菜单驱动限制在报告的 `nativeMenuDriver` 中明示。覆盖悬停/键盘、菜单动作、拖动、主会话执行、日程待办、减少动态效果及重启恢复。独立临时数据已清理。
- 本轮定向前端 3 文件 10 项、宿主 12 项测试通过；桌面构建、客户端类型检查及定向静态检查通过。本地 8080 继续返回工作区 Vite 源码，SQLite ready；未打包或发布安装包。
