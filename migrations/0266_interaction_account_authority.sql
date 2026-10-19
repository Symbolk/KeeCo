-- 0263: rewrite interaction owner/controller identifiers into the
-- authoritative identity_accounts space (AGENTS.md accountId 边界 fix,
-- 2026-10-15).
--
-- Context: WP03–WP09 wrote the ACTING USER id (identity_users) into
-- owner_account_id / controller_account_id and the interaction-keyed
-- artifact rows. The runtime now derives the AUTHORITATIVE account id
-- (identity_accounts.id) server-side for the whole interaction domain, so
-- any persisted user-space value would silently orphan its resource: the
-- owner-facing surfaces re-key by account and would no longer match.
--
-- Inventory of persisted references at the time of this migration:
--   interaction_resources.owner_account_id
--   interaction_leases.controller_account_id (controller holders only)
--   interaction_target_annotations.owner_account_id
--   interaction_deliveries.owner_account_id
--   artifacts.idempotency_key 'interaction:<userId>:sha256:…' rows
--     (attribution created_by + tenant placement become the account's
--     owner context, matching the new attachment compat boundary)
-- 0261/0262 are uncommitted work-package migrations: on a fresh database
-- every rewrite below matches zero rows and this file is a no-op. Only
-- local/dev databases that already exercised the stack hold rows.
--
-- Semantics (identical for every section):
-- - A row is a CANDIDATE when its current value is not already an
--   identity_accounts id. The NOT EXISTS guard makes re-runs idempotent and
--   never touches already-account-space values.
-- - Every candidate row is recorded in interaction_account_rewrite_0263.
--   new_value is the resolved account id, or NULL when the value cannot be
--   resolved to an active linked account (or, for artifacts, when the
--   rewritten key would collide with an existing row). NULL rows are LEFT
--   UNTOUCHED and stay auditable in the backup table — nothing is guessed.
-- - The UPDATE joins the backup table on the still-current old value, so a
--   second run rewrites nothing (idempotent) and reversal is a single
--   UPDATE ... FROM interaction_account_rewrite_0263 where new_value IS NOT NULL.

-- IF NOT EXISTS so the whole file is safe to re-apply by hand on a dev
-- database; every statement below is idempotent by construction.
CREATE TABLE IF NOT EXISTS interaction_account_rewrite_0263 (
  table_name text NOT NULL,
  row_id text NOT NULL,
  column_name text NOT NULL,
  old_value text,
  new_value text,
  rewritten_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, row_id, column_name)
);

-- 1) interaction_resources.owner_account_id
INSERT INTO interaction_account_rewrite_0263 (table_name, row_id, column_name, old_value, new_value)
SELECT 'interaction_resources', r.id, 'owner_account_id', r.owner_account_id,
  CASE WHEN a.id IS NOT NULL THEN m.account_id ELSE NULL END
FROM interaction_resources r
LEFT JOIN identity_account_memberships m ON m.user_id = r.owner_account_id AND m.status = 'linked'
LEFT JOIN identity_accounts a ON a.id = m.account_id AND a.status = 'active'
WHERE NOT EXISTS (SELECT 1 FROM identity_accounts existing WHERE existing.id = r.owner_account_id)
ON CONFLICT DO NOTHING;

UPDATE interaction_resources r
SET owner_account_id = b.new_value
FROM interaction_account_rewrite_0263 b
WHERE b.table_name = 'interaction_resources'
  AND b.column_name = 'owner_account_id'
  AND b.new_value IS NOT NULL
  AND b.row_id = r.id
  AND b.old_value = r.owner_account_id;

-- 2) interaction_leases.controller_account_id (controller holders only)
INSERT INTO interaction_account_rewrite_0263 (table_name, row_id, column_name, old_value, new_value)
SELECT 'interaction_leases', l.id, 'controller_account_id', l.controller_account_id,
  CASE WHEN a.id IS NOT NULL THEN m.account_id ELSE NULL END
FROM interaction_leases l
LEFT JOIN identity_account_memberships m
  ON m.user_id = l.controller_account_id AND m.status = 'linked'
LEFT JOIN identity_accounts a ON a.id = m.account_id AND a.status = 'active'
WHERE l.holder_kind = 'controller'
  AND l.controller_account_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM identity_accounts existing WHERE existing.id = l.controller_account_id
  )
ON CONFLICT DO NOTHING;

UPDATE interaction_leases l
SET controller_account_id = b.new_value
FROM interaction_account_rewrite_0263 b
WHERE b.table_name = 'interaction_leases'
  AND b.column_name = 'controller_account_id'
  AND b.new_value IS NOT NULL
  AND b.row_id = l.id
  AND b.old_value = l.controller_account_id;

-- 3) interaction_target_annotations.owner_account_id
INSERT INTO interaction_account_rewrite_0263 (table_name, row_id, column_name, old_value, new_value)
SELECT 'interaction_target_annotations', t.id, 'owner_account_id', t.owner_account_id,
  CASE WHEN a.id IS NOT NULL THEN m.account_id ELSE NULL END
FROM interaction_target_annotations t
LEFT JOIN identity_account_memberships m ON m.user_id = t.owner_account_id AND m.status = 'linked'
LEFT JOIN identity_accounts a ON a.id = m.account_id AND a.status = 'active'
WHERE NOT EXISTS (SELECT 1 FROM identity_accounts existing WHERE existing.id = t.owner_account_id)
ON CONFLICT DO NOTHING;

UPDATE interaction_target_annotations t
SET owner_account_id = b.new_value
FROM interaction_account_rewrite_0263 b
WHERE b.table_name = 'interaction_target_annotations'
  AND b.column_name = 'owner_account_id'
  AND b.new_value IS NOT NULL
  AND b.row_id = t.id
  AND b.old_value = t.owner_account_id;

-- 4) interaction_deliveries.owner_account_id
INSERT INTO interaction_account_rewrite_0263 (table_name, row_id, column_name, old_value, new_value)
SELECT 'interaction_deliveries', d.id, 'owner_account_id', d.owner_account_id,
  CASE WHEN a.id IS NOT NULL THEN m.account_id ELSE NULL END
FROM interaction_deliveries d
LEFT JOIN identity_account_memberships m ON m.user_id = d.owner_account_id AND m.status = 'linked'
LEFT JOIN identity_accounts a ON a.id = m.account_id AND a.status = 'active'
WHERE NOT EXISTS (SELECT 1 FROM identity_accounts existing WHERE existing.id = d.owner_account_id)
ON CONFLICT DO NOTHING;

UPDATE interaction_deliveries d
SET owner_account_id = b.new_value
FROM interaction_account_rewrite_0263 b
WHERE b.table_name = 'interaction_deliveries'
  AND b.column_name = 'owner_account_id'
  AND b.new_value IS NOT NULL
  AND b.row_id = d.id
  AND b.old_value = d.owner_account_id;

-- 5) interaction-keyed artifact rows: idempotency_key
--    'interaction:<userId>:sha256:<digest>' → account space, and
--    attribution/placement to the account's owner context (owner user +
--    owner tenant) — exactly what the new attachment compat boundary
--    writes. A candidate whose rewritten key would collide with an existing
--    (tenant_id, idempotency_key) pair records new_value NULL and is left
--    untouched — the pre-existing row wins and content addressing dedupes
--    them anyway.
INSERT INTO interaction_account_rewrite_0263 (table_name, row_id, column_name, old_value, new_value)
SELECT 'artifacts', k.id, 'idempotency_key', k.idempotency_key,
  CASE
    WHEN a.id IS NOT NULL AND owner_user.id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM artifacts x
        WHERE x.tenant_id = owner_user.tenant_id
          AND x.idempotency_key = 'interaction:' || m.account_id || ':sha256:'
            || split_part(k.idempotency_key, ':', 4)
          AND x.id <> k.id
      )
    THEN 'interaction:' || m.account_id || ':sha256:' || split_part(k.idempotency_key, ':', 4)
    ELSE NULL
  END
FROM artifacts k
LEFT JOIN identity_account_memberships m
  ON m.user_id = split_part(k.idempotency_key, ':', 2) AND m.status = 'linked'
LEFT JOIN identity_accounts a ON a.id = m.account_id AND a.status = 'active'
LEFT JOIN identity_users owner_user ON owner_user.id = a.owner_user_id AND owner_user.status = 'active'
WHERE k.idempotency_key LIKE 'interaction:%:sha256:%'
  AND NOT EXISTS (
    SELECT 1 FROM identity_accounts existing
    WHERE existing.id = split_part(k.idempotency_key, ':', 2)
  )
ON CONFLICT DO NOTHING;

UPDATE artifacts k
SET idempotency_key = b.new_value,
    created_by = owner_user.id,
    tenant_id = owner_user.tenant_id
FROM interaction_account_rewrite_0263 b
JOIN identity_account_memberships m
  ON m.user_id = split_part(b.old_value, ':', 2) AND m.status = 'linked'
JOIN identity_accounts a ON a.id = m.account_id AND a.status = 'active'
JOIN identity_users owner_user ON owner_user.id = a.owner_user_id AND owner_user.status = 'active'
WHERE b.table_name = 'artifacts'
  AND b.column_name = 'idempotency_key'
  AND b.new_value IS NOT NULL
  AND b.row_id = k.id
  AND b.old_value = k.idempotency_key;
