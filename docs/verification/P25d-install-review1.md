# 标准安装根独立授权复核

2026-09-19 13:13。原八文件87/87（含PG）通过；本独立反例说明仍需补授权边界。

## 已实证：资产检查期间撤权仍成功安装

脚本 `/tmp/keeco-standard-install-authority-root.mts` 用真实 ArtifactService、
InMemoryBlobStore、标准 parser/supply、StandardPluginService。import先正常完成，
install进入Artifact.get后将当前authority许可改为false。实际结果：

```json
{
  "outcome": "installed",
  "permitted": false,
  "scopeId": "unapproved-workspace",
  "observed": [{ "action": "install", "target": {} }]
}
```

日志同名 `.log`。install仅在一开始authorize一次，资产await后未复验，已经
撤销的主体仍提交安装和审计。相比invoke的前后检查，此路径缺少最后准入。

## 已核对：新安装目标无法参与细粒度授权

同次实际调用传入workspace scope，但authority只得到空target；现公开target
类型也仅有packageKey/installationId/componentId。管理权限不应隐式允许任意
workspace/user范围。新增安装必须在授权前规范化并携带准确package与scope
目标，由现有业务scope authority证明可授予。这里没有把测试allow-all本身当
漏洞，而是证明接口没有将请求目标交给可检查的authority。

StandardActor还只有tenantId/subjectId，MCP将消费真实user/service主体现实。
两类相同字符串ID不能合并。显式补kind，兼容旧调用只能明示受信user语义，
新MCP适配不能默默把service当user。相关audit/资源上下文保留kind。

请原作者先修这些接点并补真实回归，再继续MCP installed目标。root扩展其
独占窗口到标准安装的standard-types/service/pg与命名测试、候选SQL；其他
plugin-platform业务保持不变。无其他writer持有该窗口。缺少typedunknown
回执仍交E01，不能在此复制另一执行权威。

附SQL审查待核：CHECK(record->>'id'=id AND …) 在缺字段时结果NULL，PG会
放行；持久快照读取又直接强转类型。确认必要身份字段presence/类型与坏行
拒绝，用真实PG反例交root运行，不假设JSON CHECK已保证完整字段存在。
