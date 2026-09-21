# P21a 第一轮：资产验证、事务与生命周期

这是在途审查，请继续原 P21a 全部任务，保持既有所有权。Codex 已将 branding/tags 登记到根和 API project references，并添加 API 直接依赖；锁文件仅改变 apps/api 记录。不要重复改根配置。

只读审查已用独占内存/字节探针复现以下问题（未访问 PG）：

1. **畸形 JPEG 被接受。** `asset-policy.ts` SOF 分支未验证声明段长、精度、组件数及完整组件数据。11 字节 `ff d8 ff c0 00 02 08 00 01 00 01`，或者将段长改成 `ffff`，都输出合法 1×1 JPEG。须验证实际完整结构、支持编码及段长度边界；补正负字节测试，不得仅从伪造头读尺寸。检查其他格式是否也有同类截断或结构绕过。
2. **缺事务/审计仍成功写入。** `withinTransaction` 在 transactor=null 时伪造 handle，`recordAudit` 在 audit=null 时跳过。内存 store + allow 权限 + 这两个 null，updateProfile 实际成功改变 companyName。写操作必须在任何副作用前拒绝缺失必要依赖；公共只读降级可保留。tags 同样适用，不把 null 审计当成功。
3. **内存事务只串行不回滚。** `MemoryBrandingTransactor` 不隔离共享 Map，审计抛错后 companyName 已变且 revision=2。实现与 PG 一致的提交/回滚边界，store/audit 使用同一事务，不得只给对象起名 tx。测试 profile、asset 替换/删除以及 tags 在审计失败后的原状态、revision、审计记录全部不变，提交前读者不得看到脏数据。
4. **release 只是标记。** plugin.release 只改 releasedFlag；保留 host.branding 引用仍可 manageProfile。注释却声称关闭后调用失败。若插件关闭应停止接收，就在服务上执行并测试在途收敛与关闭后拒绝；若没有自有资源，应如实说明资源归属，不以 marker 证明真正释放。不得关闭注入的共享 pool。

Codex 当前包级 tsc 日志 `/tmp/keeco-p21a-integration-build.log`：pg.ts 的 query port 泛型定义和返回行类型不匹配，service.ts 使用不存在的 branding_forbidden 错误码。之前全量 lint 还有 memory.ts 未使用 `_content`。在途错误可完成后一起收口，不用 any/suppress 掩盖。

继续真实 host 归属与权限、十个原接口、数据库存储及事务审计、模型标签投影端口、行为测试和报告；共享 app/identity/model-gateway 写入仍归 E01/集成人，SQL 候选仍不争迁移号。只运行自身内存/回环测试，PG 交 Codex 串行验证。
