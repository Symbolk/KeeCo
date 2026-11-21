-- The source predicate is the versioned SQL snapshot of the highlights domain's
-- memoryWithdrawalRule. Both adapters classify the same three source facts.
CREATE FUNCTION highlight_withdraws_memory(old_body text, new_body text, is_deleted boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  WITH content_change AS (SELECT is_deleted AS deleted,
    old_body IS NOT DISTINCT FROM new_body AS unchanged,
    old_body IS NOT NULL AND strpos(COALESCE(new_body,''),old_body)>0 AS contains_old)
  SELECT deleted OR NOT (unchanged OR contains_old) FROM content_change
$$;

CREATE OR REPLACE FUNCTION highlight_redact_memory() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NOT highlight_withdraws_memory(OLD.body,NEW.body,NEW.deleted) THEN RETURN NEW; END IF;
  UPDATE highlights SET redacted=true,revision=revision+1,updated_at=now()
    WHERE source_kind='memory_record' AND source_id=OLD.id AND NOT redacted;
  UPDATE highlight_ops SET detail='{}' WHERE highlight_id IN
    (SELECT id FROM highlights WHERE source_kind='memory_record' AND source_id=OLD.id);
  UPDATE highlight_discovery_jobs SET redacted=true WHERE stream='memory' AND source_id=OLD.id;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

-- Occurrence is free-form JSON. A withdrawn projection retains its identity and
-- ownership, but no nested evidence text, including on discovery replay.
CREATE FUNCTION highlight_clear_withdrawn_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.redacted OR (TG_OP='UPDATE' AND OLD.redacted) THEN
    NEW.redacted := true;
    NEW.title := CASE WHEN NEW.source_kind='memory_record' THEN '记忆曾发生变化' ELSE '来源已删除' END;
    NEW.note := NULL;
    NEW.excerpt := NULL;
    NEW.reason := NULL;
    NEW.source_locator := NULL;
    NEW.occurrence := '{}'::jsonb;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER highlights_clear_withdrawn_content BEFORE INSERT OR UPDATE ON highlights
  FOR EACH ROW EXECUTE FUNCTION highlight_clear_withdrawn_content();

UPDATE highlights SET occurrence='{}' WHERE redacted;
UPDATE highlights h SET redacted=true,revision=revision+1,updated_at=now()
  WHERE NOT h.redacted AND (
    (h.source_kind='memory_record' AND NOT EXISTS
      (SELECT 1 FROM memory_records r WHERE r.id=h.source_id AND NOT r.deleted))
    OR (h.source_kind IN ('session_item','artifact_version') AND NOT EXISTS
      (SELECT 1 FROM session_items i WHERE i.id=h.source_id))
    OR EXISTS (SELECT 1 FROM unnest(h.evidence_item_ids) AS e(id)
      WHERE NOT EXISTS (SELECT 1 FROM session_items i WHERE i.id=e.id)));
UPDATE highlight_ops o SET detail='{}' FROM highlights h
  WHERE h.id=o.highlight_id AND h.redacted AND o.detail<>'{}'::jsonb;
