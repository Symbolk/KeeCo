-- Operations are immutable evidence for new commits; historical revisions are not rewritten.
CREATE TABLE document_operations (
 tenant_id text NOT NULL, owner_user_id text NOT NULL, document_id text NOT NULL,
 operation_id text NOT NULL CHECK(operation_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
 base_version bigint NOT NULL CHECK(base_version>=0), base_digest text NOT NULL,
 result_version bigint NOT NULL CHECK(result_version=base_version+1), result_digest text NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 reverts_operation_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((base_version=0 AND base_digest='') OR (base_version>0 AND base_digest ~ '^[a-f0-9]{64}$')),
 PRIMARY KEY(tenant_id,owner_user_id,document_id,operation_id),
 UNIQUE(tenant_id,owner_user_id,document_id,result_version),
 FOREIGN KEY(tenant_id,owner_user_id,document_id,result_version) REFERENCES document_revisions(tenant_id,owner_user_id,document_id,version) ON DELETE RESTRICT,
 FOREIGN KEY(tenant_id,owner_user_id,document_id,reverts_operation_id) REFERENCES document_operations(tenant_id,owner_user_id,document_id,operation_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX document_operation_single_revert ON document_operations(tenant_id,owner_user_id,document_id,reverts_operation_id) WHERE reverts_operation_id IS NOT NULL;
COMMENT ON TABLE document_operations IS 'Immutable content commit evidence; existing Document owner_user_id is a legacy resource reference, not a new account identity.';
