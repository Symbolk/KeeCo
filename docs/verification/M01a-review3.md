# M01a 续作提示

继续原 M01a-review2 的迁移集来源整改，不扩大范围。Codex 观察到你在二分语法错误；当前 migration-scan.ts 约48行的 block comment 内含字面量 `*/backend/migrations`，其中 `*/` 提前结束了注释，后续解析错误是连锁反应。先将注释改为无此终止序列的普通描述，再跑精确类型/测试定位剩余实际错误，避免继续以整个文件片段二分。

根 tools typecheck 另有你原代码的 validate.ts 未使用 `_dropped` 与未使用赋值 `real`；定向 ESLint 须清零。原 review2 的作用域分离、真实路径/摘要、DDL残留、账本重生成与计数口径仍全部待验证，不能仅修语法结束。根配置和其他任务仍不改，零数据库访问。
