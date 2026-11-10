CREATE TABLE skill_hub_contributions (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  account_id text NOT NULL,
  source_key text NOT NULL,
  skill_id text NOT NULL,
  community_user_id text NOT NULL,
  facts jsonb NOT NULL,
  UNIQUE (tenant_id, account_id, source_key, skill_id, community_user_id)
);
