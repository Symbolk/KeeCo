# C01 第五轮：非 HTTP 分支不能由缺字段进入

第四轮两文件 / 41 项已由 Codex 独立通过。新增独占临时 fixture 又复现 `errors: []`：

- 唯一源码 `apps/api/src/constants.ts:1` 为 `export const unused = '/api/public/v1/phantom';`，没有任何注册。
- 人工条目为 `DELETE /api/public/v1/phantom`，accepted，implementationKind=node-anchor，指向该行，使用正确 digest、存在的 fixture 证据和 pass/0 结果。
- protocol **缺失**或为任意未知字符串 **typo** 均通过。

原因是 `manual.protocol !== 'http'` 把缺失/未知字段都放入 WS/升级证据分支。请对 protocol 作严格枚举/必填验证（普通与人工统一），node-anchor 只接受明确支持的升级协议及匹配方法，不能用“不等于 HTTP”判定。补缺失、未知、HTTP 方法伪装升级的反例和真实升级正对照，保留全部历史范围。

继续原 C01 文件所有权，仅定向测试/lint/format。不是要求构建新的通用 validator；修复当前错误的宽泛条件并更新 P19。如需历史默认值须显式归一到 HTTP，绝不能默认有升级权威。
