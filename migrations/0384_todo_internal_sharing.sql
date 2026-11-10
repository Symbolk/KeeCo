-- Explicit shares extend personal_todos; ownership and all original IDs remain unchanged.
CREATE TABLE personal_todo_members (
 id text PRIMARY KEY CHECK(keeco_is_uuid_v7(id)),
 todo_id text NOT NULL REFERENCES personal_todos(id),
 account_id text NOT NULL REFERENCES identity_accounts(id),
 role text NOT NULL CHECK(role IN ('assignee','participant')),
 organization_id text REFERENCES identity_tenants(id),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(todo_id,account_id)
);
CREATE UNIQUE INDEX personal_todo_one_assignee ON personal_todo_members(todo_id) WHERE active AND role='assignee';
CREATE INDEX personal_todo_member_inbox ON personal_todo_members(account_id,todo_id DESC) WHERE active;
CREATE TABLE personal_todo_share_commands (
 id text PRIMARY KEY CHECK(keeco_is_uuid_v7(id)),
 todo_id text NOT NULL REFERENCES personal_todos(id),
 actor_account_id text NOT NULL REFERENCES identity_accounts(id),
 command_key text NOT NULL,
 payload text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(todo_id,actor_account_id,command_key)
);
