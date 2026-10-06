-- Explicit account deletion may erase its historical personal data. Normal writes remain forbidden.
CREATE OR REPLACE FUNCTION retired_product_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('keeco.purge', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Retired product data is read-only; use the Session owner' USING ERRCODE = '55000';
END;
$$;

CREATE OR REPLACE FUNCTION session_retired_alias_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('keeco.purge', true) = 'on' THEN RETURN OLD; END IF;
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
