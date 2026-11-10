-- Preserve historical aliases without permitting a product identity to return.
-- Reads and the earlier migration evidence remain untouched.
CREATE FUNCTION session_retired_alias_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.source_kind = 'assistant' THEN
      RAISE EXCEPTION 'Historical product aliases are read-only' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.source_kind = 'assistant' THEN
      -- An exact old backfill replay remains a read-only no-op. Never replace
      -- the original row, and never permit a different or missing mapping.
      IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM session_aliases a
        WHERE a.tenant_id=NEW.tenant_id AND a.source_kind=NEW.source_kind
          AND a.source_id=NEW.source_id AND a.session_id=NEW.session_id) THEN
        RETURN NULL;
      END IF;
      RAISE EXCEPTION 'Retired product aliases cannot be created' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER session_retired_alias_guard
BEFORE INSERT OR UPDATE OR DELETE ON session_aliases
FOR EACH ROW EXECUTE FUNCTION session_retired_alias_guard();
