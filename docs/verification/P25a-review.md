# P25a 中途审查：样例校验假阳性

继续同一 P25a 任务及原文件所有权。Codex 运行当前校验器，基线为 175 checks / 65 schema validations、退出 0；这不能单独证明样例语义被充分检查。以下反例均在复制出的独占临时 fixture 中运行，未修改官方原件或仓库样例；测试后已删除临时目录。

## 必须修复的三个复现

对样例改动时同步更新其 lock 中 sha256 和 bytes，保留原先的“应合法”预期，确保测试语义校验而非摘要不匹配：

1. `samples/a2a/message-send-request.json` 的首个 Part 同时含原有 text 和新增 data：`{text: '...', data: {unexpectedSecondContent: true}}`。官方 Part 是 oneof content，应拒绝多个成员；当前退出 0、175 checks 全通过。parseProto 虽提取 oneofs，checkProtoValue 没有实施互斥约束。
2. `samples/a2a/tasks-get-response.json` 的 result.status.timestamp 改为对象 `{not:'a timestamp'}`。当前把所有 google.protobuf.* 当任意 JSON，仍退出 0。Timestamp/Empty/Struct/Value 的 JSON 形态并不相同，不能全部放行。
3. lock 内任一样例 validation.expect 改成未知值 `not-a-real-verdict`，当前不校验枚举且落入 ok 分支，仍退出 0。锁文件结构、判定枚举和 check 配置必须先严格验证，未知规则不能算通过。

## 其他验收要求

- 优先消费官方生成的校验制品/SDK；如果保留自写 proto 子集校验器，明确其支持范围并针对 oneof、标量/枚举、well-known types、重复字段别名写反例，不能把正则字段提取器称为完整协议符合性检查。
- 摘要检测和语义检测分别测试。后者须更新被改样例摘要，证明不是只因 checksum fail 而侥幸拒绝。官方 artifact 原字节保持不变。
- `entry.path` 违规后不能在后续循环继续 readJson；`validation.schema`、check 的跨文件引用也要安全相对路径、已声明资源和真实路径闭包验证。先拒绝再读，勿用真实秘密做反例。
- 当前 AJV 输出大量 ignored format（int64/uint16/uri/byte 等）；按所声明的样例校验范围处理有意义的格式，或清楚列出未验证范围，不能静默忽略后宣称全语义有效。
- 原任务中的来源/许可/SDK精确版本和完整角色×传输支持矩阵仍须完成；静态快照不代表生产协议互操作完成。

仅在既定 P25a 文件内完成实现、行为反例和报告，不改根依赖/业务适配器或其他任务文件。
