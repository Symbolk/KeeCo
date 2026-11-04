-- 个人提供方应用所有者（2026-10-30 个人提供方应用所有权计划 §固定契约 3/4）。
-- 0335 不可修改：所有者列与三类隔离唯一键在此追加。owner 是 personal 应用
-- 的唯一归属权威；tenant_id 只保留首次登记时的内部凭据分区。历史 personal
-- 行的 owner 保持 NULL——不认领、不重写 ID 与引用。历史异常 product 行
-- （旧存储允许 product 带 tenantId，同 provider/clientId 可跨租户多行）同样
-- 落在索引之外原样保留；每个新索引都是 0335 旧键在合法行子集上的投影，
-- 存量不可能违反，升级无需回填。

ALTER TABLE connection_provider_apps
  ADD COLUMN owner_kind text CHECK (owner_kind IN ('account','local-owner')),
  ADD COLUMN owner_id text;

-- 0335 的 UNIQUE (provider_id, tenant_scope, client_id) 是表级约束，名字由
-- PG 自动生成——不猜名，按列集合从 pg_constraint 查找后删除（对象名经
-- search_path 解析到本 schema，与迁移运行器约定一致）。
DO $$
DECLARE legacy_unique text;
BEGIN
  SELECT c.conname INTO legacy_unique
  FROM pg_constraint c
  WHERE c.conrelid = to_regclass('connection_provider_apps')
    AND c.contype = 'u'
    AND c.conkey = ARRAY[
      (SELECT a.attnum FROM pg_attribute a
        WHERE a.attrelid = c.conrelid AND a.attname = 'provider_id'),
      (SELECT a.attnum FROM pg_attribute a
        WHERE a.attrelid = c.conrelid AND a.attname = 'tenant_scope'),
      (SELECT a.attnum FROM pg_attribute a
        WHERE a.attrelid = c.conrelid AND a.attname = 'client_id')
    ];
  IF legacy_unique IS NOT NULL THEN
    EXECUTE format('ALTER TABLE connection_provider_apps DROP CONSTRAINT %I', legacy_unique);
  END IF;
END $$;

-- 三类应用隔离唯一键：product 全局（仅 tenant_id IS NULL 的合法全局行；
-- 历史异常 product 行不参与约束、也不构成当前有效产品）、enterprise 按
-- 租户、personal 按 owner（跨租户稳定，同 owner 跨 tenant 得到同一权威
-- appId）。
CREATE UNIQUE INDEX connection_provider_apps_product_ident
  ON connection_provider_apps (provider_id, client_id)
  WHERE app_type = 'product' AND tenant_id IS NULL;
CREATE UNIQUE INDEX connection_provider_apps_enterprise_ident
  ON connection_provider_apps (provider_id, tenant_scope, client_id)
  WHERE app_type = 'enterprise';
CREATE UNIQUE INDEX connection_provider_apps_personal_ident
  ON connection_provider_apps (provider_id, owner_kind, owner_id, client_id)
  WHERE app_type = 'personal' AND owner_kind IS NOT NULL AND owner_id IS NOT NULL;
