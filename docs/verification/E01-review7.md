# E01 第七轮：实际字节读取的取消与资源关闭

2026-09-19 12:04。第六轮已正常终态，root 独立复跑 authority、skill bytes、dispatch/model-bound 四文件 **86/86 通过**，日志 `/tmp/keeco-e01-review6-root-tests.log`。这些回归保留。

但是 review6 末尾的阻塞读取反例仍未修复。root 对终态源码执行：

```sh
PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node --import tsx /tmp/keeco-e01-skill-cancel-probe.mjs
```

得到 `/tmp/keeco-e01-review6-root-cancel.log`：

```text
after_abort_while_read_pending { settled: false, returns: 0 }
after_manual_release { result: 'skill_read_canceled', returns: 1 }
```

首次遗漏 tsx loader 的直接 node 调用仅产生 module-resolution 错误，不能当业务失败；以上是正确加载当前 TS 源码后的重跑结果。探针用真实 SkillService/InMemorySkillStore 和合法 v2 manifest，仅字节源用可控 gate。

## 必须补齐

- 当前 `openArtifact` 不接收取消信号，`iterator.next()` 阻塞时 while 顶部的 signal 检查不起作用；不能只测两次已完成读取之间的取消。把取消/截止时间沿实际消费链传到字节 IO 的所有者，并提供可确认结束的清理契约。
- API `getInstruction` 到领域读路径不能丢失取消；检查准入编译、运行推进、流读取期间的生命周期和失败退出，不能仅证明直接调用 readInstruction(signal)。
- 等待中的 open/proof/read、预先取消、读失败、越限和正常结束均应有界。定义借用资源和本次读取拥有资源的边界；关闭不伪造持久 Run 取消。
- 不采用 Promise.race 后遗留 IO，不假定 async generator.return 可以中断其内部 await，不把清理失败吞掉当释放成功。
- 新增真实可控阻塞源及实际 Artifact 适配路径的行为回归：abort/截止时间会使读取结束，底层读取关闭得到确认，迟到字节不被消费，监听器释放，关闭/取消重复安全。保留现有 tenant/digest/size 授权与完整可信插件上下文。

范围仍为 E01 已授权 runtime/skills/artifacts 及 API 薄接线文件；identity、Office、A2A/ACP、model-gateway legacy-import 仍由其他写入者独占。接口增量需求先核对现有调用者，不建立新框架。PG 和全仓检查由 root 串行；编码者只做限定测试、类型、lint/format，更新 E01.md 的真实限制。生产 Office 工具注册、服务主体权威与多 Agent 差异仍在完整目标，不以本轮收口替代。
