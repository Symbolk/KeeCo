-- 0107 wrote a PostgreSQL regular expression with doubled backslashes in a
-- standard SQL string. It rejected valid ISO lease timestamps on new bindings.
-- Keep the historical migration immutable and replace only its format check.
ALTER TABLE mcp_installed_bindings
  DROP CONSTRAINT mcp_installed_binding_owner_lease;

ALTER TABLE mcp_installed_bindings
  ADD CONSTRAINT mcp_installed_binding_owner_lease CHECK (
    (jsonb_typeof(facts->'ownerLeaseUntil') = 'null' OR
      (jsonb_typeof(facts->'ownerLeaseUntil') = 'string' AND
       facts->>'ownerLeaseUntil' ~
         '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$')) IS TRUE
  );
