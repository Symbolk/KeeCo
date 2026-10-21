# 桌面模型目录与配置恢复（2026-10-20）

本轮对应桌面会话首页的“模型列表加载失败 / 默认模型不可用”。已恢复当前开发桌面端的模型目录和原默认模型，并修复模型配置恢复路径。

## 根因与处理

1. 本机 `/api/self/v1/models?view=execution` 实际返回 200、空目录，默认模型接口返回原 GLM-5.2 的 connected 资源定位符、`available=false`。设备授权和企业成员关系仍有效。
2. 测试服务 KeeCo 目录中的 37 条历史 tenant grant 的 `tenant_id` 已迁至当前企业，`subject_id` 仍保留旧企业标识，导致企业模型授权校验正确拒绝这些记录。3 条后来添加的 ASR 授权引用正常。
3. 逐条按原始 grant ID、原始模型 ID、模型调用名、供应商 ID、原授权范围、原状态与迁移后的所属企业核对，37 条均可证明是同一历史授权。通过 `scripts/maintenance/repair-model-tenant-grants.mjs` 修正这 37 条授权的 subject 引用。没有更换账号、模型或 grant 主键，没有调整用户/团队授权、路由、模型配置或供应商凭据。
4. 首页与会话把默认模型不可用塞进目录读取错误，造成界面误报“加载失败”。共享输入框现在用独立的 `modelUnavailableReason`，保留发送拦截，在选择面板直接展示原因、刷新与配置操作。
5. 配置窗口没有启用个人供应商加载，且个人模型创建、连接测试等 API 没有解包后端 `{data: ...}`，拿不到后端供应商/模型 ID。已修复响应契约，并补充实际 HTTP 响应形状的回归测试。未添加至目录的个人发现模型不能直接设为默认，界面指向模型服务管理。

## 历史数据修复记录

修复只在测试服务执行，未发布新安装包或生产服务。正式写入前完成独立 TEST 临时 schema 演练，再在事务中锁定源证据与目标记录、重算计划指纹、拒绝冲突，写入完整 before/after 审计后提交。

- 计划 SHA-256：`3bff828b9202453545ca200db88d66bbf8e5473a4e142f196a1b8f0d18eccaf3`。
- 数据库审计 ID：`01a159b6-ee6d-77db-bfd4-0df0893be7d3`，action：`model.grants.tenant-remap`。
- 本地受限备份：`.local/model-recovery-20261020/audit.json`（0600，含原始与修复后的授权行；不含供应商凭据）。数据库审计为持久权威记录。
- 回滚必须逐条锁定 grant、核对当前行仍等于审计的 `after`，再恢复 `before.subject_id` 并追加审计；当前记录有漂移时停止。独立演练已验证从 receipt 恢复原始行。

后续使用维护脚本须明确给定源/目标 schema、旧/新企业标识和新 receipt 路径。默认只 preview，正式应用必须附 `--apply <preview fingerprint>`；不支持凭企业名称猜测映射，也不把所有 tenant grant 不加证明地改成 tenant_id。

## 验证与边界

- 独立 TEST 数据库：`node scripts/acceptance/model-tenant-grants.mjs`，9 项验证通过，包括 preview 保留原行、旧计划拒绝、原授权撤销拒绝、模型证据不符拒绝、冲突拒绝、receipt 写入失败时更新与审计一同回滚、ID 保持、重复 preview 和恢复原行。源/目标临时 schema 均已清理。
- 前端 9 个文件、125 项相关测试通过；前端 TypeScript 与定向 ESLint 通过。
- 浏览器：独立 SQLite、附件目录、cookie、内存随机主密钥及本机协议模拟器。验证空目录与默认不可用的区分、面板原因和恢复按钮、原窗口配置服务、真实 HTTP 连接测试与默认保存、返回会话即时显示默认模型。临时数据库、附件和宿主均已清理。截图在 `.local/model-recovery-20261020/empty-recovery.png`、`configured.png`。
- 日常桌面只回读现有状态：接口返回 37 个聊天模型；原 connected 默认定位符不变，GLM-5.2 为 `available=true`；原生桌面 AX 与截图均显示“GLM-5.2 · 通明湖中心-测试企业 · 默认”。画面证据：`.local/model-recovery-20261020/desktop-restored.png`。
- 本轮没有在日常库创建测试会话、模型或供应商，没有向真实模型提交验收消息。连接恢复与协议模拟验收不代表所有真实供应商生成能力通过，也不代表 DMG/EXE 安装验收。

本地仍由现有开发宿主管理当前工作区与 Vite；未改变本地配置、云端资源接入方式或工作目录。
