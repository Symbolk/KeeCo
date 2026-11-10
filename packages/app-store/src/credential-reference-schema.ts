const columns = `id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('connection','provider-app')),
  record_id TEXT NOT NULL, authority_kind TEXT NOT NULL, authority_id TEXT NOT NULL,
  item_id TEXT NOT NULL, configuration_key TEXT NOT NULL, created_at TEXT NOT NULL,
  revoked_at TEXT, CHECK(scope=authority_kind AND record_id=authority_id)`;
const unique = `CREATE UNIQUE INDEX store_credential_references_active ON store_credential_references
  (owner_kind,owner_id,tenant_id,scope,record_id,authority_kind,authority_id,item_id,configuration_key)
  WHERE revoked_at IS NULL`;
const changed = [
  'id',
  'owner_kind',
  'owner_id',
  'tenant_id',
  'scope',
  'record_id',
  'authority_kind',
  'authority_id',
  'item_id',
  'configuration_key',
  'created_at'
]
  .map((key) => `OLD.${key}<>NEW.${key}`)
  .join(' OR ');
export const sqliteCredentialReferenceSchema = [
  { sql: `CREATE TABLE store_credential_references (${columns})` },
  { sql: unique },
  {
    sql: `CREATE TRIGGER store_credential_references_immutable BEFORE UPDATE ON store_credential_references
    WHEN ${changed} OR NEW.revoked_at IS NULL OR (OLD.revoked_at IS NOT NULL AND OLD.revoked_at<>NEW.revoked_at)
    BEGIN SELECT RAISE(ABORT, 'credential_reference_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_credential_references_no_delete BEFORE DELETE ON store_credential_references
    BEGIN SELECT RAISE(ABORT, 'credential_reference_immutable'); END`
  }
];
/** DDL proposal only. Production migration numbering and application belong to the root. */
export const appStoreCredentialReferencesPgDdl = `
CREATE TABLE store_credential_references (${columns});
${unique};
CREATE FUNCTION store_credential_references_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'credential_reference_immutable'; END IF;
  IF ${changed} OR NEW.revoked_at IS NULL OR (OLD.revoked_at IS NOT NULL AND OLD.revoked_at<>NEW.revoked_at)
    THEN RAISE EXCEPTION 'credential_reference_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_credential_references_immutable BEFORE UPDATE OR DELETE ON store_credential_references
  FOR EACH ROW EXECUTE FUNCTION store_credential_references_immutable();
`;

/** Forward-only extension. Existing references retain their unbound legacy meaning. */
export const sqliteCredentialReferenceIdentitySchema = [
  { sql: 'ALTER TABLE store_credential_references ADD COLUMN external_identity_json TEXT' },
  {
    sql: `CREATE TRIGGER store_credential_reference_identity_immutable BEFORE UPDATE ON store_credential_references
    WHEN OLD.external_identity_json IS NOT NEW.external_identity_json
    BEGIN SELECT RAISE(ABORT, 'credential_reference_immutable'); END`
  }
];
