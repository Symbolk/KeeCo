# P07-L/W 第二份独立边界审查

2026-09-19 13:09 左右。只读业务源码；Cursor 正在修 review1 三项，源码所有权未变。本报告不重复全盘可读、脱离 pgid、祖先目录符号链接竞争三项。以下六项均已实测，当前不建议开放生产不受信宿主。

探针 `/tmp/keeco-p07l-review2-independent.mts`；首轮日志 `.log`，增加清理确认后的日志 `/tmp/keeco-p07l-review2-independent-confirmed.log`。执行 `PATH=/Users/zhpeng/.nvm/versions/node/v24.18.0/bin:$PATH node --import tsx /tmp/keeco-p07l-review2-independent.mts`，退出 0。使用当前真实公开端口，macOS Seatbelt 与真实 Node 子进程；没有读真实秘密、PG 或修改业务文件。

## 1. host.close 在 credentials.resolve 期间返回后仍允许晚启动（高）

`process-host.ts / IsolatedStdioHost.spawn, close`：将凭据端口卡在 Promise gate；调用 spawn 后等待 resolve 确已进入，随后 await host.close。60ms 后 spawn 仍未 settle。解除 gate 后，spawn 真实返回 OwnedStdioProcess；Node 输出 `late-started\n`，PID 65703 的 kill(pid,0) 成功。

```json
{"case":"host_close_during_credentials","settledBeforeCredentials":false}
{"case":"spawn_after_host_close","pid":65703,"output":"late-started\n","alive":true}
```

close 仅设置 closed，既不拥有在途请求，也未在异步凭据返回后复验关闭状态。应停止在途 admission，并让关闭等待实际启动请求/已创建资源收敛；不能仅在下一次 spawn 入口检查 closed。

## 2. credentials 挂起时 abort/startTimeout 不收敛；取消后还创建子进程（高）

同一真实端口，新 host，`startTimeoutMs:20`，resolve gate 已进入后 abort。等待 60ms，spawn 仍未 settle。解除 gate 后，通过仅记录 PID、不改变 spawn 行为的 Node child_process.spawn 包装器确认新建 **1 个**真实子进程，随后才终止并抛 `IsolationPolicyError: stdio spawn aborted`。

```json
{
  "case": "abort_during_credentials",
  "settledAfter60ms": false,
  "newSpawnCount": 1,
  "result": "IsolationPolicyError: stdio spawn aborted"
}
```

因此 startTimeout 目前只限制 waitForSpawn，不限制 credentials；已撤销请求仍有 OS 启动效果。需覆盖整个启动阶段、在每个异步边界复验，并消化迟到凭据结果，不 abort 借用的 caller signal。

## 3. 文件增长突破 maxReadBytes，实际读出约 1MiB（高）

`workspace-files.ts / read`：真实临时文件初始 1 byte，grant.maxReadBytes=8。在原始 fstatSync 返回该文件 size=1 后，用包装钩子向同一真实文件追加 1MiB；原始 readFileSync 原样执行。

```json
{ "case": "file_growth_after_stat", "budget": 8, "readBytes": 1048577, "realFileBytes": 1048577 }
```

这是 size 检查与实际读取之间的数据增长竞争，不是 review1 的路径竞争。必须让实际读取请求总量有界（通常读取预算加 1 用于判断超限）；不能只读完再检查。特殊文件类型、FIFO 和无效预算也需按这个实际 I/O 边界处理；本探针没有打开 FIFO，未把未测试分支声称已复现。

## 4. WorkspaceAccess 保留 grant 可变原引用，旧授权扩展到新 turn/write（高）

构造 grant 只准 read、turn-one；创建 workspaceFilesFromGrant 后，仅修改调用者保留的同一个 grant：turnId='turn-two'、allow.push('write')。不创建新 access、不重新授权。第二 turn 读取成功，写入真实文件 7 bytes；原 turn 反而不再匹配。

```json
{ "case": "mutable_grant", "secondTurnRead": "x", "addedWrite": 7, "originalTurnAccepted": false }
```

TS readonly 不冻结对象。公开 grant、principal、allow、roots、预算都需要防外部可变别名影响；运行时当前授权应通过明确端口更新/撤销，不能变成修改原对象自动提升旧能力。

## 5. terminal 输出按 UTF-16 切片，突破字节预算并返回非法字符（中）

真实 Node 子进程执行 `process.stdout.write('😀')`，grant.maxOutputBytes=1。await terminals.wait 后：

```json
{
  "case": "utf8_terminal_budget",
  "budget": 1,
  "result": { "stdout": "\ud83d", "stderr": "", "truncated": true, "exitCode": 0, "signal": null },
  "stdoutBytes": 3
}
```

captureBudgeted 用 chunk.slice(0, remaining)，remaining 是字节却作为 UTF-16 code-unit 数。得到孤立高代理项，其 UTF-8 序列化为 3 bytes。应按字节预算保留完整 Unicode 边界，stdout/stderr 合计与脱敏后的返回体均需有界。

## 6. terminal handle 返回内部同一对象，与可变 grant 组合跨 turn 复用（高）

create 得到真实 opaque handle，在第一 turn 正常完成；随后把原 grant.turnId 和返回 handle.turnId 都改为 turn-two。原 terminal 服务 output(handle) 成功返回原进程输出。未创建第二 turn 授权或新终端。

```json
{
  "case": "mutable_terminal_handle",
  "secondTurnOutput": {
    "stdout": "\ud83d",
    "stderr": "",
    "truncated": true,
    "exitCode": 0,
    "signal": null
  }
}
```

LiveTerminal.handle 与外部句柄共享引用；lookup 比较时两边都已被同一次修改污染。身份应在内部不可变保存，返回副本/冻结值不能成为其权威来源；清理仍需允许原资源 owner 对已撤销 grant 完成释放。

## 源码快照与清理证据

两次短探针执行前后的以下 SHA-256 均相同，说明这些是稳定快照的实际结果；Cursor 仍在修改任务中，不代表其未来交付仍有相同结果。

| 文件                   | SHA-256                                                          |
| ---------------------- | ---------------------------------------------------------------- |
| process-host.ts        | 7ad503210829f27a08139b426e058635c0696b87e1cb109d893004fca6c4d59d |
| process-lifecycle.ts   | 2656d8a6f8f3d1db2511bd9f211c47cd6251c3ef9f046888d3b50ea4a049bdd6 |
| workspace-access.ts    | ba84260f9b883a70727965da3ca7951b3d39fc892d94ef4d8aeee3a8012d9319 |
| workspace-files.ts     | 5487ef334712ac258ed925459df3a96a735ec1d4e6a08758680f8f2bf6531cf7 |
| workspace-terminals.ts | 3d965e9264b55813690d77e543b93dcae900322a37a58c7bcfcddb6488649220 |
| sandbox-policy.ts      | f628e0dd0469b639634be0a6c4eb7f17849a8dadbf4a5eb068c9fc7e7711543e |

finally 调用业务 close/releaseAll，随后兜底终止自有 PID 并等待 100ms；最终对全部记录 PID **65703、65749、65794** 执行 kill(pid,0)，均已不存在，`stillAlive:[]`。临时目录已删除且 existsSync=false，日志 `cleanupConfirmed:true`。这不是只发送清理信号，也没有把仍存活进程遗留给用户。
