-- Preserve original references and fix the external identity for newly issued references.
ALTER TABLE store_credential_references ADD COLUMN external_identity_json TEXT;
CREATE FUNCTION store_credential_reference_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.external_identity_json IS DISTINCT FROM NEW.external_identity_json
    THEN RAISE EXCEPTION 'credential_reference_immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER store_credential_reference_identity_immutable BEFORE UPDATE ON store_credential_references
  FOR EACH ROW EXECUTE FUNCTION store_credential_reference_identity_immutable();
