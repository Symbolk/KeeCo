-- P16 batch 1: per-tenant memory-store configuration registry, ported from
-- the legacy migration 0031_capability_domains.sql (memory_stores section)
-- with the 0085 jsonb-camelCase pass already reflected in the final shape.
-- Platform rule: no cross-table foreign keys in the new system, so the legacy
-- REFERENCES tenants(id) ON DELETE CASCADE clause is intentionally dropped;
-- the UNIQUE(tenant_id, name) constraint and the tenant+created index are
-- preserved.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

CREATE TABLE IF NOT EXISTS memory_stores (
    id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9]{12}$'),
    tenant_id text NOT NULL,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    scope text NOT NULL DEFAULT 'tenant',
    config jsonb NOT NULL DEFAULT '{}'::jsonb,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

CREATE INDEX IF NOT EXISTS memory_stores_tenant_created_idx
    ON memory_stores (tenant_id, created_at DESC);

COMMIT;
