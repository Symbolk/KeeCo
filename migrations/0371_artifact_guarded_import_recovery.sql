-- Guarded consumer uploads retain an explicit fail-closed crash recovery policy.
ALTER TABLE artifacts ADD COLUMN recovery_policy TEXT CHECK (recovery_policy IS NULL OR recovery_policy = 'retire-on-interruption');
