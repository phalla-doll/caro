-- Phase 2 PostgreSQL / Supabase schema for Caro

CREATE TABLE IF NOT EXISTS posts (
  post_id       TEXT PRIMARY KEY,
  post_url      TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  author_name   TEXT,
  caption       TEXT,
  created_at    TIMESTAMPTZ,
  saved_at      TIMESTAMPTZ DEFAULT NOW(),
  slide_count   INTEGER NOT NULL,
  tags          TEXT[] DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS media_slides (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id       TEXT NOT NULL REFERENCES posts(post_id) ON DELETE CASCADE,
  slide_index   INTEGER NOT NULL,
  media_type    TEXT NOT NULL CHECK (media_type IN ('photo', 'video', 'animated_gif')),
  original_url  TEXT NOT NULL,
  storage_key   TEXT NOT NULL,
  public_url    TEXT,
  file_size     BIGINT,
  UNIQUE(post_id, slide_index)
);

CREATE INDEX IF NOT EXISTS idx_posts_author_handle ON posts(author_handle);
CREATE INDEX IF NOT EXISTS idx_posts_saved_at ON posts(saved_at DESC);
