-- P21a SCHEMA CANDIDATE — Branding (per-login-host) + global tags + audit.
-- This file is a CANDIDATE for review, not a migration: it does not claim a
-- migration number (migrations/ currently ends at 0037_execution_binding; the
-- next number is the integrator's to assign) and is never applied by P21a.
-- Tables are unqualified like every migration in this repo: the pool's
-- search_path resolves them into the keeco schema, so the co-tenant
-- old database's public tables are never touched.
--
-- Coordination flags for the integrator:
--   * platform_login_hosts is IDENTITY-OWNED. P21a only reads it (hostname →
--     host resolution, default-host fallback, known-host check for asset
--     writes). If the identity stream (E01/后续) ships its own login-host
--     table, that one wins and this block is dropped; the branding tables
--     then reference it instead.
--   * Column shapes track the legacy contract where behavior depends on it
--     (0060: jsonb story lines, bigint revisions that start at 1, nullable
--     updated_by; 0091: hostname CHECKs, ON DELETE CASCADE). A few CHECKs are
--     deliberately STRICTER than legacy — content_type allowlist, sha256 hex,
--     byte_size = octet_length, locale/theme/length caps — legacy enforced
--     those only in the application layer; this candidate also pins them in
--     the table.
--   * updated_by is plain nullable text. Legacy 0060 referenced users(id)
--     ON DELETE SET NULL; here users is identity-owned (E01), so the FK is
--     the integrator's to add once that table exists (repo precedent:
--     model_providers.owner_user_id is also plain text pending identity).
--   * No pg_trgm dependency: the tags search index is a plain btree. The
--     catalog is platform-global and small (tens to hundreds of rows); legacy
--     search is contains-ILIKE, which btree does not accelerate anyway. If
--     the catalog grows large, add the commented trgm index (needs the
--     pg_trgm extension, an operator decision this candidate does not make).

-- ---------------------------------------------------------------------------
-- Login hosts (identity-owned; read by branding)
-- ---------------------------------------------------------------------------

CREATE TABLE platform_login_hosts (
  id text PRIMARY KEY,
  -- Normalized hostname (lowercase, port stripped). Legacy-exact 0091
  -- CHECKs: already lower, never empty. Empty/unknown hostnames fall back to
  -- the default row IN THE RESOLVER, never to a stored '' hostname.
  hostname text NOT NULL UNIQUE
    CHECK (hostname = lower(hostname) AND hostname <> ''),
  display_name text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(id) <> '')
);
CREATE UNIQUE INDEX platform_login_hosts_single_default
  ON platform_login_hosts ((true)) WHERE is_default;

-- ---------------------------------------------------------------------------
-- Branding profiles (one row per host)
-- ---------------------------------------------------------------------------

CREATE TABLE platform_branding_profiles (
  host_id text PRIMARY KEY REFERENCES platform_login_hosts (id) ON DELETE CASCADE,
  profile_key text NOT NULL DEFAULT 'platform-default'
    CHECK (btrim(profile_key) <> ''),
  company_name text NOT NULL CHECK (btrim(company_name) <> '' AND length(company_name) <= 120),
  company_short_name text NOT NULL DEFAULT '' CHECK (length(company_short_name) <= 120),
  product_name text NOT NULL DEFAULT '' CHECK (length(product_name) <= 120),
  product_short_name text NOT NULL DEFAULT '' CHECK (length(product_short_name) <= 120),
  login_card_subtitle text NOT NULL DEFAULT '' CHECK (length(login_card_subtitle) <= 200),
  -- jsonb (the legacy 0060 contract, kept deliberately): the store writes the
  -- JSON text itself and the driver reads back the parsed array. A text[]
  -- would re-encode through PG's array-literal parser and mangle embedded
  -- quotes/backslashes/newlines in story lines.
  login_story_lines jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(login_story_lines) = 'array')
    CHECK (jsonb_array_length(login_story_lines) <= 12),
  admin_title text NOT NULL DEFAULT '' CHECK (length(admin_title) <= 120),
  app_title text NOT NULL DEFAULT '' CHECK (length(app_title) <= 120),
  default_locale text NOT NULL DEFAULT 'zh-CN'
    CHECK (default_locale IN ('zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR')),
  theme_color text NOT NULL DEFAULT '#7C3AED' CHECK (theme_color ~ '^#[0-9A-Fa-f]{6}$'),
  copyright_text text NOT NULL DEFAULT '' CHECK (length(copyright_text) <= 200),
  support_email text NOT NULL DEFAULT '',
  support_url text NOT NULL DEFAULT '' CHECK (support_url = '' OR support_url ~ '^https?://'),
  privacy_url text NOT NULL DEFAULT '' CHECK (privacy_url = '' OR privacy_url ~ '^https?://'),
  terms_url text NOT NULL DEFAULT '' CHECK (terms_url = '' OR terms_url ~ '^https?://'),
  icp_number text NOT NULL DEFAULT '' CHECK (length(icp_number) <= 64),
  -- Null when the write was anonymous/system (legacy 0060: ON DELETE SET NULL).
  updated_by text,
  -- Optimistic-concurrency revision (legacy 0060): starts at 1, bumps on
  -- every profile write (revision = revision + 1).
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_branding_profiles_host_idx
  ON platform_branding_profiles (host_id, updated_at DESC);

-- ---------------------------------------------------------------------------
-- Branding assets (one row per host+slot; bytes in the row)
-- ---------------------------------------------------------------------------

-- bytea decision: assets are ≤5 MiB, read-often/write-rare, always fetched
-- whole by (host_id, slot). Keeping bytes in the row gives the domain its
-- atomic "asset replace + audit" transaction on ONE connection (no
-- cross-store 2-phase) and lets sha256/content verify as a single CHECK.
-- The blob-store port stays the right home for tenant artifacts (P13);
-- branding assets are platform-owned chrome, not tenant content.
CREATE TABLE platform_branding_assets (
  host_id text NOT NULL REFERENCES platform_login_hosts (id) ON DELETE CASCADE,
  slot text NOT NULL
    CHECK (slot IN ('logo', 'logo_dark', 'logo_mark', 'favicon', 'login_background')),
  content_type text NOT NULL
    CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/x-icon')),
  content bytea NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  byte_size integer NOT NULL,
  -- Dimensions/coding-process validity are enforced by the upload validator
  -- before the bytes reach this table; they are not persisted columns.
  -- Per-slot caps (1 MiB logo/mark, 512 KiB favicon, 5 MiB background) are
  -- likewise domain-enforced; this CHECK is the hard global bound.
  CONSTRAINT platform_branding_assets_size
    CHECK (byte_size = octet_length(content) AND byte_size BETWEEN 1 AND 5242880),
  -- Asset revision (legacy 0060): the store's UPSERT pins 1 on the first
  -- INSERT and sets revision = revision + 1 on every replace.
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  -- Null when the write was anonymous/system.
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (host_id, slot)
);

-- ---------------------------------------------------------------------------
-- Branding audit (append-only; written in the same transaction as the write)
-- ---------------------------------------------------------------------------

CREATE TABLE branding_audit_log (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT '',
  actor_user_id text NOT NULL,
  action text NOT NULL
    CHECK (action IN ('branding.profile.update', 'branding.asset.update', 'branding.asset.reset')),
  resource_type text NOT NULL CHECK (resource_type = 'platform_branding'),
  resource_id text NOT NULL,
  ip_address text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX branding_audit_log_resource_time_idx
  ON branding_audit_log (resource_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Global tags (platform-wide; case-insensitive label uniqueness)
-- ---------------------------------------------------------------------------

CREATE TABLE global_tags (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR id ~ '^[A-Za-z0-9]{12}$'),
  label text NOT NULL CHECK (btrim(label) <> '' AND length(label) <= 100),
  -- lower(trim(label)), maintained by the store on every label write (the
  -- code-side tagLabelKey); UNIQUE adjudicates create/update conflicts as
  -- 23505 → tag_conflict. Not a generated column because the partial-update
  -- SQL writes label and label_key as a paired COALESCE.
  label_key text NOT NULL UNIQUE CHECK (label_key = lower(btrim(label))),
  icon_key text NOT NULL DEFAULT '' CHECK (length(icon_key) <= 100),
  avatar_url text NOT NULL DEFAULT '' CHECK (avatar_url = '' OR avatar_url ~ '^https?://'),
  badge text NOT NULL DEFAULT '' CHECK (length(badge) <= 50),
  color_theme text NOT NULL DEFAULT 'system' CHECK (length(color_theme) <= 32),
  color_hex text NOT NULL DEFAULT '' CHECK (color_hex = '' OR color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  type text NOT NULL DEFAULT 'general'
    CHECK (type IN ('general', 'official', 'hot', 'feature', 'model', 'agent',
                    'context', 'billing', 'source', 'custom')),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  sort_order integer NOT NULL DEFAULT 0,
  -- NO usage_count column: usage is computed live by the reader port
  -- (non-deleted models' model_types/model_features + agent catalog tags).
  -- A stored count would be a denormalized lie the moment a model moves.
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Default listing order; label is every sort's tiebreak, like the legacy
-- order fragments.
CREATE INDEX global_tags_sort_idx ON global_tags (sort_order, label);
-- If contains-ILIKE search needs to scale later (extension is operator-owned):
-- CREATE EXTENSION IF NOT EXISTS pg_trgm;
-- CREATE INDEX global_tags_label_trgm_idx ON global_tags USING gin (label gin_trgm_ops);

CREATE TABLE tags_audit_log (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT '',
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('tag.create', 'tag.update', 'tag.delete')),
  resource_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tags_audit_log_resource_time_idx
  ON tags_audit_log (resource_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Seed: the default host and its KeeCo default profile
-- (values mirror defaultProfile() exactly; the application falls back to the
-- same values when no store is wired, so the seed and the code must not drift)
-- ---------------------------------------------------------------------------

INSERT INTO platform_login_hosts (id, hostname, display_name, is_default)
VALUES ('default', 'localhost', 'KeeCo', true);

INSERT INTO platform_branding_profiles (host_id, company_name, company_short_name,
  product_name, product_short_name, login_card_subtitle, login_story_lines,
  admin_title, app_title, default_locale, theme_color, copyright_text)
VALUES ('default', 'KeeCo', 'KeeCo', 'KeeCo', 'KeeCo',
  '使用你的账号继续',
  '[
    "每一程，都从一束微光启航",
    "我们循光相遇，在彼此眼中认出方向",
    "从一句回应开始，到一路并肩守望",
    "智能记住每次选择，也听见未说的愿望",
    "散落的经验，在一次次同行中汇成回响",
    "一个人的灵感，渐渐点亮众人的星芒",
    "记忆开始沉淀，智慧由此生长",
    "我们一步步向前，终将抵达更远的地方",
    "当今天终于成为曾经向往的模样",
    "新的故事，又从下一束微光启航"
  ]'::jsonb,
  'KeeCo 管理台', 'KeeCo', 'zh-CN', '#7C3AED', '© 2026 KeeCo');
