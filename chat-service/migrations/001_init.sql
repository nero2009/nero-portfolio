CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS documents (
  id            bigserial PRIMARY KEY,
  source_type   text NOT NULL CHECK (source_type IN ('post','profile','project','readme')),
  source_key    text NOT NULL,
  title         text NOT NULL,
  url           text,
  content_hash  text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_key)
);

CREATE TABLE IF NOT EXISTS chunks (
  id            bigserial PRIMARY KEY,
  document_id   bigint NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index   int NOT NULL,
  heading       text,
  anchor        text,
  content       text NOT NULL,
  embed_text    text NOT NULL,
  content_hash  text NOT NULL,
  embedding     vector(1536) NOT NULL,
  token_count   int,
  UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS chunks_document_id_idx ON chunks (document_id);

CREATE TABLE IF NOT EXISTS ingest_runs (
  id            bigserial PRIMARY KEY,
  commit_sha    text,
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  status        text NOT NULL,
  docs_added    int,
  docs_updated  int,
  docs_unchanged int,
  docs_deleted  int,
  chunks_embedded int,
  embed_tokens  int
);

CREATE TABLE IF NOT EXISTS usage_daily (
  day               date PRIMARY KEY,
  requests          int NOT NULL DEFAULT 0,
  embed_tokens      bigint NOT NULL DEFAULT 0,
  prompt_tokens     bigint NOT NULL DEFAULT 0,
  completion_tokens bigint NOT NULL DEFAULT 0,
  est_cost_usd      numeric(10,6) NOT NULL DEFAULT 0
);
