-- Evidence is owned by parent tasks. Protocol keys/hashes are not entity IDs.
CREATE TABLE evaluation_plans (id uuid PRIMARY KEY, digest text NOT NULL UNIQUE, body jsonb NOT NULL);
CREATE TABLE evaluation_trials (id uuid PRIMARY KEY, request_key text NOT NULL UNIQUE, parent_id uuid NOT NULL, plan_digest text NOT NULL, body jsonb NOT NULL);
CREATE INDEX evaluation_trials_parent ON evaluation_trials(parent_id,plan_digest);
CREATE TABLE evaluation_budgets (parent_id uuid NOT NULL, plan_digest text NOT NULL, calls integer NOT NULL CHECK(calls>=0), deadline timestamptz, PRIMARY KEY(parent_id,plan_digest));
-- Same public task remains exposed across sessions, renamed assets and new plans.
CREATE TABLE evaluation_final_uses (content_key text PRIMARY KEY, claim text NOT NULL, parent_id uuid NOT NULL, lineage_id uuid NOT NULL);

CREATE TABLE evaluation_environments (parent_id uuid NOT NULL, plan_digest text NOT NULL, task_digest text NOT NULL, environment_digest text NOT NULL, PRIMARY KEY(parent_id,plan_digest,task_digest));
