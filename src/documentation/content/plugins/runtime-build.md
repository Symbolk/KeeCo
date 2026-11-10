# Go 插件运行时构建与本地执行

保留 builtin、HTTP、MCP。新增可选的部署能力：服务启动后构建可信 Go 源码，
在安装阶段准备制品，在调用阶段通过进程管道或动态库函数执行。

## 接入边界

包仍声明 HTTP 合同、descriptor、schema、操作与权限。本地部署绑定选择
`process`（stdin/stdout）或 `in_process`（Go函数），复用 Cordis 请求/结果信封，
不发起 HTTP 网络请求。绑定存在时，失败不回退网络执行。MCP保持原路径。

构建与进程管理位于 `internal/platform/pluginbuild`；Harness只接受组合根注入的
LocalExchange，保留租户、操作、调用身份、结果信封和schema检查。插件不导入
`backend/internal`，manifest不增加主机路径或编译命令。此功能默认关闭。

## 配置

平台 YAML 增加：

```yaml
plugins:
  runtime_build_file: /etc/tlaic/plugin-builds.yaml
```

部署文件示意（摘要均须替换成真实值）：

```yaml
cache_root: /var/lib/tlaic/plugin-builds
driver: docker
docker_binary: /usr/bin/docker
build_image: registry.example.com/go-builder@sha256:<64位摘要>
runtime_image: registry.example.com/plugin-runtime@sha256:<64位摘要>
allow_in_process: false
bindings:
  - manifest_digest: sha256:<生产CLI输出的manifest摘要>
    plugin_key: main
    contract: harness.tool.v1
    source_root: /opt/tlaic/plugin-sources/dsh
    source_digest: sha256:<source-digest输出的源码摘要>
    package: ./cmd/plugin
    mode: process
    # 可选：限定具体安装。省略则匹配这个精确manifest的所有合法安装。
    # installation_id: deployment:acme.dsh.main
```

通过原子替换文件更新 bindings，新增包无需重启。其余设置改变需要重启。省略
installation_id共享的是可信制品；平台仍执行安装和调用授权，每次process调用
启动独立进程。禁止重叠的通用绑定与具体安装绑定。

安装物化后、最终注册前构建制品，失败保留检查点并记录 `installation_build_failed`。
同一幂等请求可重试。构建阶段不加载动态库、不运行init。随部署提供的包及已有安装
也可在首次调用时构建。相同绑定共享管理器持有的构建任务；请求取消只停止等待，
不会取消其他安装等待的编译。服务关闭会取消构建。首版没有单独的构建任务查询API。

## SDK与工具

公共SDK位于 `plugins/sdk/local`，仅依赖标准库；参考 `example/main.go`。

```go
func TLAICInvokeV1(ctx context.Context, body []byte) ([]byte, error) {
    return local.Invoke(ctx, body, handler)
}
func main() {
    if err := local.ServeOne(context.Background(), os.Stdin, os.Stdout, handler); err != nil {
        os.Exit(1)
    }
}
```

动态库必须导出准确的TLAICInvokeV1签名。边界仅使用context与字节，无需平台链接
外部SDK。进程从stdin读取一条JSON，向stdout输出一条JSON后退出；日志写stderr。
请求携带Cordis invocation、幂等键及Host提供的身份/授权限制；回复包含status及
Cordis结果/错误信封。SDK示例实现echo，包descriptor和policy必须声明相同操作。

从仓库根目录执行：

```sh
# 对独立Go模块先vendor依赖，再固定源码摘要。
go -C backend run ./cmd/tlaic-plugin source-digest /opt/tlaic/plugin-sources/dsh
go -C backend run ./cmd/tlaic-plugin inspect /opt/tlaic/plugin-packages/dsh

# 可选：启动服务前预构建；同一缓存只能由一个管理器持有。
go -C backend run ./cmd/tlaic-plugin runtime-build \
  --config /etc/tlaic/plugin-builds.yaml \
  --installation deployment:acme.dsh.main --manifest sha256:<真实摘要>
```

源码摘要覆盖全部相对路径和文件，包括vendor；拒绝符号链接与特殊文件。构建使用
独立快照、`-mod=vendor`，禁用go.work、用户Go配置、在线工具链和依赖下载。
同一源码、包路径、模式及构建身份复用制品。使用前验证制品摘要；同一manifest绑定
不能更换源码或模式，升级应使用新manifest摘要。建议把源码摘要纳入包资源。

Docker使用本机默认daemon和bind mount，不支持远程daemon源码分发。镜像必须预先
准备且固定摘要；构建镜像提供/bin/sh和go，动态库还需要C编译器。进程制品关闭CGO。
各API副本使用独立缓存、相同源码和部署绑定；首版没有集群构建调度/自动分发服务。

## 资源策略

| 项目       | 当前固定上限                                          |
| ---------- | ----------------------------------------------------- |
| 构建       | 同时1个，待处理总数8个，执行2分钟                     |
| 源码       | 64 MiB、8192个目录项、路径4096字节                    |
| 制品       | 单个256 MiB、持久缓存准入预算2 GiB、最多128个制品目录 |
| 调用       | 同时4个，超出立即拒绝，调用30秒                       |
| 请求/结果  | 各4 MiB；子进程诊断输出64 KiB                         |
| Docker构建 | CPU 1核、内存1 GiB、PID 128、临时盘1 GiB              |
| Docker调用 | CPU 1核、内存256 MiB、PID 64、临时盘64 MiB            |
| 动态库     | 最多8个加载尝试，包括可能已映射的失败加载             |

容器禁网、只读根文件系统、移除capabilities、禁止提权；调用使用非root用户。
直接需要联网或常驻订阅的插件继续使用现有HTTP/MCP服务。首版本地进程没有常驻池。
缓存满时拒绝新构建，不自动删除代码；停止服务后由运维清理旧制品和异常退出的临时目录。
不可变绑定记录最多4096条；缓存目录不可被组用户或其他用户写入。

可信本机验证可显式配置 `driver: trusted_native` 和绝对路径 `go_binary`，无需镜像。
此模式不继承应用环境，只提供固定工具链变量、单进程构建及Go内存软目标，
没有操作系统级CPU、内存或磁盘硬隔离。

## 动态库限制

仅 `allow_in_process: true` 允许 `mode: in_process`。加载前校验Go版本、平台、
重要构建参数及共同依赖；Go loader最终检查共享包兼容性。Linux库不能加载到macOS。
主服务部署时须保留对应工具链和构建设置。

init与插件调用拥有宿主权限。取消是协作式的，不能强制中止忽略context的代码，
也不能提供单插件CPU/内存硬限制。异常goroutine、os.Exit及内存耗尽仍可能影响主服务。
撤销绑定仅阻止后续调用，不卸载代码、不撤销外部作用。

Go不支持关闭动态库，也不保证同一Go包的多版本热替换。回退应保留旧绑定及运行时
版本，不能覆盖.so完成更新。企业常规插件优先process或HTTP/MCP，in_process仅用于
经过审核且接受上述约束的自研实现。
