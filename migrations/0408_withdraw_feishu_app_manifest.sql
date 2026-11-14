-- The plugin supplies Feishu. Preserve installation, credential and historical version references.
UPDATE application_heads SET version_id=NULL,revision=revision+1
  WHERE version_id IS NOT NULL AND app_id IN
  (SELECT id FROM applications WHERE app_key='keeco.feishu');
