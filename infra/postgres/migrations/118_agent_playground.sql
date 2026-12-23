CREATE TABLE IF NOT EXISTS agent_harness_rules (
  account_id uuid PRIMARY KEY REFERENCES channel_accounts(id) ON DELETE CASCADE,
  instructions text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_playground_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_playground_sessions_owner_idx
  ON agent_playground_sessions(account_id,created_by,created_at DESC);
CREATE TABLE IF NOT EXISTS agent_playground_turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES agent_playground_sessions(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  user_text text NOT NULL,
  response jsonb NOT NULL,
  context_snapshot jsonb NOT NULL,
  vote text CHECK (vote IN ('up','down')),
  feedback_reason text NOT NULL DEFAULT '',
  feedback_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(session_id,request_id)
);
