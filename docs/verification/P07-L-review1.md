# P07-L 首次根验收与独立反例

2026-09-19 13:01。原三文件 34/34 通过，日志
`/tmp/keeco-p07l-first-root-tests.log`。以下反例说明不能据此开放不受信宿主。
全部只用本次创建的临时目录、合成 marker 和自有短寿命子进程，无真实秘密。

## 1. 未批准读取真实成功

`/tmp/keeco-p07l-independent.mts` 在 workspace 的兄弟目录放置合成 marker，
仅批准 workspace，无 extraReadRoots。通过真实 IsolatedStdioHost/Seatbelt
启动 Node fixture，结果读到 `synthetic-other-tenant-marker`。profile 目前忽略
readRoots 并允许整个 `/`，黑名单不构成租户隔离。必须落实最小系统/runtime
启动读取与明确批准资源读取；不能因为初次启动失败退回全盘读取，也不能只
补此次 marker 路径黑名单。stdio 和原工具宿主均审查，未验证能力不得公开。

## 2. 脱离进程组后虚报清理成功

同一 fixture 用 Node spawn({detached:true,stdio:'ignore',env:{}}) 创建八秒
子进程，unref，父进程仍在运行。root 调 owned.close 后得到：

```json
{ "released": true, "parentExited": true, "remainingPids": [], "pipesClosed": true, "reason": null }
```

但 detached 子进程仍活（PID 61078，本次 root finally 已确认发送 SIGKILL）。
日志 `/tmp/keeco-p07l-independent.log`。只枚举原 pgid 无法证明允许 fork
的整树结束。需可靠 OS containment 或禁止可脱离的行为并实证；不能快照一次
父子关系就称无竞态。资源确认失败必须诚实，不能接受虚假的 released。

## 3. 工作区中间目录替换可越界读取

`/tmp/keeco-workspace-race-root.mts` 在 contain/lstat 完成后、实际 openSync
之前，用钩子精确模拟并发者把 workspace/sub 换成指向自有 outside 的符号链接。
真正 openSync 保持原样执行。结果返回 `synthetic-outside`，17 bytes。
日志 `/tmp/keeco-workspace-race-root.log`。O_NOFOLLOW 仅约束最终路径分量，
不能阻止祖先目录替换；写入的 mkdir/temp/rename 也需同等审查与实际负例。
不能只在读后检查越界，因为未授权字节已经读取；Node 无合适原子目录句柄
API 时，使用已有实际 OS 限制的资源执行方式或显式拒绝未证明能力，继续完成
安全方案，不能冒充 race-safe。

## 接续要求

Cursor 保持原 P07-L/W 独占源码及测试窗口，优先修复以上真实反例，然后完成
原目标的生命周期与授权测试。还需检查 credentials.resolve 期间 abort/close、
late spawn 的资源所有权和真正有界读，不能把 host.close 仅置 closed 标记当
作在途启动已取消。root 不改业务源码；不改 E01/index、ACP/MCP 或其他领域。
真实退出码、macOS实际隔离/清理证据必须保留，PG/全仓check仍由root运行。
