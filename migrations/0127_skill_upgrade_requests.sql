-- A Skill upgrade is proposed by the collaboration runtime and decided by its
-- human owner. Model tools cannot write the decision or publish a revision.
CREATE TABLE skill_upgrade_requests (
  tenant_id text NOT NULL REFERENCES identity_tenants(id) ON DELETE CASCADE,
  id text NOT NULL,
  collaboration_id text NOT NULL REFERENCES collaborations(id),
  requested_by text NOT NULL,
  report_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','published','failed')),
  body jsonb NOT NULL CHECK (jsonb_typeof(body)='object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,id),
  UNIQUE (tenant_id,collaboration_id,report_id),
  FOREIGN KEY (tenant_id,report_id) REFERENCES ako_reports(tenant_id,id),
  CHECK (body->>'tenantId'=tenant_id AND body->>'id'=id
    AND body->>'collaborationId'=collaboration_id
    AND body->>'requestedBy'=requested_by AND body->>'reportId'=report_id
    AND body->>'status'=status)
);
CREATE INDEX skill_upgrade_requests_collaboration ON skill_upgrade_requests(tenant_id,collaboration_id,status);
CREATE TRIGGER skill_upgrade_requests_purge_barrier BEFORE INSERT OR UPDATE ON skill_upgrade_requests
  FOR EACH ROW EXECUTE FUNCTION reject_purged_tenant_write();
