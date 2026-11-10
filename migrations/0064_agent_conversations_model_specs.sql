-- 0064: Agent conversations and model specs (P21 long-tail endpoints).
--
-- agent_conversations: the user's chat sessions with agents (title, model,
-- last message, pinned, message count). agent_conversation_messages: the
-- messages within each conversation. model_specs: the catalog of model
-- specifications (vendor, protocol capabilities, I/O modes, pricing).

CREATE TABLE IF NOT EXISTS agent_conversations (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  agent_id text NOT NULL DEFAULT '',
  agent_name text NOT NULL DEFAULT '',
  model_id text NOT NULL DEFAULT '',
  model_name text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  last_message text NOT NULL DEFAULT '',
  message_count integer NOT NULL DEFAULT 0,
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_conversations_user_idx ON agent_conversations (tenant_id, user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_conversation_messages (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES agent_conversations (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_conv_messages_conv_idx ON agent_conversation_messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS model_specs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT '',
  vendor text NOT NULL DEFAULT '',
  publisher text NOT NULL DEFAULT '',
  official_name text NOT NULL DEFAULT '',
  base_model_name text NOT NULL DEFAULT '',
  display_name text NOT NULL DEFAULT '',
  protocol_capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_modes jsonb NOT NULL DEFAULT '[]'::jsonb,
  output_modes jsonb NOT NULL DEFAULT '[]'::jsonb,
  context_window integer NOT NULL DEFAULT 0,
  max_output integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
