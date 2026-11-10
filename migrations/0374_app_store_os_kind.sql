-- Historical system-app remains KeeCo's built-in domain kind. No data rewrite.
ALTER TABLE store_items DROP CONSTRAINT store_items_kind_check;
ALTER TABLE store_items ADD CONSTRAINT store_items_kind_check
  CHECK(kind IN ('system-app','os-app','external-app','agent','skill','workflow','model','plugin'));
