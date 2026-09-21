# D01 第二轮集成反馈

Codex 已确认第二次干净构建缺模块错误消除，仅剩 E01 runs.ts 两处 refused 分支类型错误。保持文件所有权，不代改 E01。P20 不能写预计一次全绿；前端构建、完整镜像启动和运行期依赖尚未实际通过。

本任务仍有自己的类型错误，不能全部归给 E01/P22：`tsc -p tsconfig.tools.json --noEmit` 在 tests/container-delivery.test.ts 报 13 项（未用的 ts-expect-error、check-container.mjs 缺声明、回调隐式 any）。见 /tmp/keeco-current-tools-typecheck.log。请新增 scripts/check-container.d.mts（此文件纳入 D01 所有权），为真实导出提供准确类型，移除无效 suppress，定向验证 tests 类型问题清零，不能通过根规则或 any 掩盖。

补充交付要求：P20 中的过程应以真实 exit code 为准，管道 tail/grep 的成功不是 build/test 退出码。静态自实现 dockerignore matcher 是子集，不要当作真实 Docker 上下文泄露检测；独占临时 context 可用无敏感 marker + COPY 产物验证真实规则。报告区分 fixture 机制探针与应用镜像，给当前已证结论和待验收条件。Codex 已新增 office-kernel 根 reference 和公开 ./node-host 子路径，D01 后续复验用当前工作树/锁文件。

不要反复重跑尚未修复的 E01 镜像构建；先完成上述自身类型/静态反馈和报告，待集成通知解除构建门槛后再进行完整应用镜像验收。所有自有代码定向 lint、format、test 需通过。不要修改全局 Docker 配置、既有容器或卷。
