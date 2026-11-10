-- Immutable task suites, candidate instruction bytes and measured reports.
-- Every read and write is scoped by the authenticated tenant. Reports are
-- evidence, never an execution or publication authority by themselves.
CREATE TABLE ako_suites (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (body->>'tenantId' = tenant_id AND body->>'id' = id)
);

CREATE TABLE ako_candidates (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (body->>'tenantId' = tenant_id AND body->>'id' = id)
);

CREATE TABLE ako_reports (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  id text NOT NULL,
  candidate_id text NOT NULL,
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, candidate_id) REFERENCES ako_candidates(tenant_id, id),
  CHECK (body->>'tenantId' = tenant_id AND body->>'id' = id AND body->>'candidateId' = candidate_id)
);
CREATE INDEX ako_reports_candidate ON ako_reports(tenant_id, candidate_id, created_at DESC);

CREATE TRIGGER ako_suites_purge_barrier BEFORE INSERT OR UPDATE ON ako_suites
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER ako_candidates_purge_barrier BEFORE INSERT OR UPDATE ON ako_candidates
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
CREATE TRIGGER ako_reports_purge_barrier BEFORE INSERT OR UPDATE ON ako_reports
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
