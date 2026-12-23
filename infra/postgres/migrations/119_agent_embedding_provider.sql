CREATE TABLE IF NOT EXISTS agent_embedding_provider_settings (
  provider text PRIMARY KEY CHECK(provider IN ('openai','openrouter','siliconflow','openai_compatible')),
  enabled boolean NOT NULL DEFAULT false,
  api_key_encrypted text,
  base_url text NOT NULL,
  model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_embedding_one_enabled_idx
  ON agent_embedding_provider_settings(enabled) WHERE enabled;

CREATE TABLE IF NOT EXISTS relay_schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
-- 首次升级继承旧嵌入配置；全新安装没有旧配置时也标记完成。
DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('119_agent_embedding_provider'));
  IF NOT EXISTS (SELECT 1 FROM relay_schema_migrations WHERE name='119_agent_embedding_provider') THEN
    INSERT INTO agent_embedding_provider_settings(provider,enabled,api_key_encrypted,base_url,model)
    SELECT provider,enabled,api_key_encrypted,base_url,embedding_model FROM agent_provider_settings
    WHERE NOT EXISTS (SELECT 1 FROM agent_embedding_provider_settings)
    ON CONFLICT DO NOTHING;
    INSERT INTO relay_schema_migrations(name) VALUES('119_agent_embedding_provider');
  END IF;
END $$;
