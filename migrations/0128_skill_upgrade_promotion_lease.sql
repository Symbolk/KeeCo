-- Extend the original upgrade request with a retryable publication claim and
-- keep the collaboration and report inside the same tenant.
CREATE UNIQUE INDEX collaborations_tenant_id_id_for_skill_upgrades ON collaborations(tenant_id,id);
ALTER TABLE skill_upgrade_requests
  ADD CONSTRAINT skill_upgrade_requests_tenant_collaboration_fk
  FOREIGN KEY (tenant_id,collaboration_id) REFERENCES collaborations(tenant_id,id);
ALTER TABLE skill_upgrade_requests ADD COLUMN promotion_lease_until timestamptz;
ALTER TABLE skill_upgrade_requests DROP CONSTRAINT skill_upgrade_requests_status_check;
ALTER TABLE skill_upgrade_requests
  ADD CONSTRAINT skill_upgrade_requests_status_check
  CHECK (status IN ('pending','approved','publishing','rejected','published','failed'));
ALTER TABLE skill_upgrade_requests
  ADD CONSTRAINT skill_upgrade_requests_promotion_lease_check
  CHECK ((body->>'promotionLeaseUntil')::timestamptz IS NOT DISTINCT FROM promotion_lease_until);
