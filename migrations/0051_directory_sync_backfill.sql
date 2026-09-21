-- Forward migration 0051: directory-sync backfill — materialize bindings from
-- the roles projection and anchor tenants for users provisioned between 0040
-- and round 23. Promoted verbatim by root (round 23, 2026-09-20 16:40) from
-- docs/verification/P01-directory-sync-backfill.sql; depends on 0040.

-- P01 round 23 candidate (the future migrations/0051): directory-sync
-- backfill for identity users provisioned between 0040 and this candidate.
--
-- Why: 0040 materialized the identity_users.roles projection into
-- identity_user_roles bindings exactly once, at migration time. Users
-- created afterwards through paths that predate the round-23 sync landed
-- as projection-only rows (the preMigrationProjectionWrites fallback, the
-- legacy import before its round-23 fix, raw fixture SQL): the directory
-- sees no bindings — deny(not_granted) — and tenants first used after 0040
-- have no identity_tenants row — deny(unknown_tenant). From this candidate
-- on, every provisioning write maintains the anchor and the bindings in
-- its own transaction (packages/identity/src/pg.ts createUserWithBindings,
-- packages/identity/src/legacy-migration.ts), so this backfill converges
-- the residue once and then stays a no-op.
--
-- Coordination flags for the integrator:
--   * data-only: no DDL, no new tables or views; safe to re-run. Every
--     write is ON CONFLICT DO NOTHING (0040 house style).
--   * direction: bindings materialize FROM the projection exactly like the
--     0040 backfill — canonicalizing the legacy 'employee' alias onto
--     'member'; unknown codes match no role row and are skipped, they are
--     NOT granted; identity_role_projection_reconciliation (0040) reports
--     the remaining drift, it is never auto-rewritten.
--   * revocation safety: a projection the directory already rewrote
--     (replaceUserRoles rewrites it inside the same transaction) IS the
--     binding set, so the INSERT..SELECT below re-derives exactly what
--     exists. A role a directory revocation removed is absent from both
--     sides and cannot come back.
--   * '' platform anchor: no tenant row is created for '' (0040 rule 2).

-- 1. Bindings for projection-only users (0040 idiom, unchanged).
INSERT INTO identity_user_roles (user_id, role_id)
SELECT DISTINCT u.id, r.id
FROM identity_users u
CROSS JOIN LATERAL jsonb_array_elements_text(u.roles) AS projected (code)
JOIN identity_roles r
  ON r.code = CASE WHEN projected.code = 'employee' THEN 'member' ELSE projected.code END
 WHERE jsonb_typeof(u.roles) = 'array'
ON CONFLICT DO NOTHING;

-- 2. Tenant anchors for tenants whose first user arrived after 0040 (the
--    0040 idiom plus the explicit '' exclusion: the platform anchor never
--    gets a row).
INSERT INTO identity_tenants (id, name, status)
SELECT DISTINCT u.tenant_id, u.tenant_id, 'active'
FROM identity_users u
WHERE u.tenant_id <> ''
ON CONFLICT (id) DO NOTHING;

-- Integrity guard (0040 style): every non-platform user must now sit on an
-- anchored tenant — the unknown_tenant failure mode this candidate removes.
DO $$
DECLARE orphaned integer;
BEGIN
  SELECT count(*) INTO orphaned
  FROM identity_users u
  LEFT JOIN identity_tenants t ON t.id = u.tenant_id
  WHERE u.tenant_id <> '' AND t.id IS NULL;
  IF orphaned <> 0 THEN
    RAISE EXCEPTION
      'directory sync backfill: % users still on unanchored tenants', orphaned;
  END IF;
END $$;
