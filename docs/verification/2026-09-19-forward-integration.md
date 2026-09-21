# 已验收候选 SQL 的正式迁移接入

2026-09-19 12:46，root 集成并独立执行；未运行生产迁移或修改历史 SQL。

- `migrations/0038_branding_tags.sql`：来自已验收 P21a 候选的实际 DDL，
  保留 login-host、branding profile/assets、global tags、两域 audit 与默认种子。
- `migrations/0039_model_catalog_import.sql`：来自已验收 M01b 候选的批次与
  checkpoint DDL。恢复仍为事务失败后整批重试，checkpoint 不冒充中途提交。

只删除候选文件开头的说明、换成正式迁移说明；实际 DDL 未改写。P21a 先前
真实 PG 17 项、M01b 本轮两文件 31 项（其中两个真实 PG 场景）仍是各域行为
证据，下面另验正式迁移与既有 schema 的组合，而非用旧证据代替集成。

## root 真实数据库验证

脚本 `/tmp/keeco-forward-0038-0039-root.mjs`，Node24，显式读取唯一
测试连接 `.local/test-database.yaml`，创建随机独占 `forward_<UUID>` schema。
只复制前 37 条迁移到临时目录并先应用，然后写入自有 tenant.memory 与模型
provider fixture；再用正式目录升级。日志
`/tmp/keeco-forward-0038-0039-root.log`，最终退出 0：

```json
{
  "baseline": 37,
  "applied": ["0038_branding_tags.sql", "0039_model_catalog_import.sql"],
  "identityAndCatalogPreserved": true,
  "publicUntouched": true,
  "replayEmpty": true,
  "status": "ready",
  "tablesVerified": 8
}
```

逐项断言八张新表存在，默认 hostname 为 localhost；identity/model fixture
整行 JSON 前后相等；第二次 migrate 返回空，databaseStatus 为 ready；public
表集合前后相等。finally 已删除仅本次拥有的 schema、关闭 pool 并清理临时目录。
第一次脚本的 provider fixture 漏填无默认值的 created_at/updated_at，触发23502；
已补齐合法 fixture 后重跑。该错误未到新迁移，不算业务 SQL 缺陷。

## 尚未完成的组合

P21a 的正式 API/bootstrap 权限与原页面接线继续待办；这次没有注册生产服务。
P01b/P01c、A2A、ACP、MCP、WebSearch、标准包安装仍由各 writer 更新候选，
root 未提前给其不稳定 SQL 编号。M01b 未映射字段与完整旧数据切换仍未完成。
全仓 check 最新仍是 12:36 的在途 lint 失败快照，不以这次数据库成功替代。

另已补 WebSearch 的 API manifest 与 API/root tsconfig reference；ignore-scripts
package-lock-only 后独立比较只变 apps/api dependency 记录，没有其他版本或
integrity 改变。未注册路由，不宣称 WebSearch 生产调用已经可用。
