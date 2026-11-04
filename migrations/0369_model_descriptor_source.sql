-- Model-domain description integrity, never model execution or marketplace authorization.
CREATE TABLE model_source_evidence (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('provider','model','route')),
 resource_id TEXT NOT NULL, model_id TEXT, predecessor_id TEXT REFERENCES model_source_evidence(id), body JSONB NOT NULL
);
CREATE TABLE model_source_heads (
 tenant_id TEXT NOT NULL, kind TEXT NOT NULL, resource_id TEXT NOT NULL,
 evidence_id TEXT NOT NULL REFERENCES model_source_evidence(id), PRIMARY KEY(tenant_id,kind,resource_id)
);
CREATE INDEX model_source_route_inventory ON model_source_evidence(tenant_id,model_id,resource_id);
CREATE TABLE model_descriptor_revisions (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, model_id TEXT NOT NULL, digest TEXT NOT NULL, body JSONB NOT NULL
);
CREATE FUNCTION reject_model_source_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'model_source_immutable'; END;
$$;
CREATE TRIGGER model_source_evidence_immutable BEFORE UPDATE OR DELETE ON model_source_evidence FOR EACH ROW EXECUTE FUNCTION reject_model_source_mutation();
CREATE TRIGGER model_descriptor_revision_immutable BEFORE UPDATE OR DELETE ON model_descriptor_revisions FOR EACH ROW EXECUTE FUNCTION reject_model_source_mutation();
