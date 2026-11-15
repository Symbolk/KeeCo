-- Transfer existing resource identities and encrypted data in place.
ALTER TABLE store_credential_references RENAME TO plugin_resource_credential_references;
ALTER TABLE store_external_artifacts RENAME TO plugin_resource_external_artifacts;
ALTER TABLE store_external_attempts RENAME TO plugin_resource_external_attempts;
ALTER TABLE store_external_authorizations RENAME TO plugin_resource_external_authorizations;
ALTER TABLE store_external_files RENAME TO plugin_resource_external_files;
ALTER TABLE store_external_jobs RENAME TO plugin_resource_external_jobs;
ALTER TABLE store_external_lineages RENAME TO plugin_resource_external_lineages;
ALTER TABLE store_external_partitions RENAME TO plugin_resource_external_partitions;
ALTER TABLE store_external_scan_receipts RENAME TO plugin_resource_external_scan_receipts;
ALTER TABLE store_external_uploads RENAME TO plugin_resource_external_uploads;
ALTER TABLE store_install_commands RENAME TO plugin_resource_install_commands;
ALTER TABLE store_install_operation_events RENAME TO plugin_resource_install_operation_events;
ALTER TABLE store_install_operations RENAME TO plugin_resource_install_operations;
ALTER TABLE store_install_plans RENAME TO plugin_resource_install_plans;
ALTER TABLE store_install_receipts RENAME TO plugin_resource_install_receipts;
ALTER TABLE store_install_revisions RENAME TO plugin_resource_install_revisions;
ALTER TABLE store_installations RENAME TO plugin_resource_installations;
ALTER TABLE store_item_heads RENAME TO plugin_resource_item_heads;
ALTER TABLE store_items RENAME TO plugin_resource_items;
ALTER TABLE store_legacy_migration_events RENAME TO plugin_resource_legacy_migration_events;
ALTER TABLE store_legacy_migrations RENAME TO plugin_resource_legacy_migrations;
ALTER TABLE store_publication_admissions RENAME TO plugin_resource_publication_admissions;
ALTER TABLE store_source_items RENAME TO plugin_resource_source_items;
ALTER TABLE store_source_revisions RENAME TO plugin_resource_source_revisions;
ALTER TABLE store_versions RENAME TO plugin_resource_versions;
ALTER TABLE external_app_data_records RENAME TO plugin_resource_data_records;

CREATE OR REPLACE FUNCTION store_record_operation_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO plugin_resource_install_operation_events(id,operation_id,record_json)
    VALUES(NEW.event_id,NEW.id,NEW.record_json);
  RETURN NEW;
END $$;
