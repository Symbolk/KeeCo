-- New installs retain their own identity. Existing rows, references and history
-- are unchanged; exact-instance selection is enforced by the original service.
ALTER TABLE store_installations
  DROP CONSTRAINT store_installations_owner_kind_owner_id_item_id_key;
CREATE INDEX store_installations_owner_item ON store_installations(owner_kind,owner_id,item_id);
