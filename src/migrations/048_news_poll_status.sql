-- ============================================================
-- SabiSweat: Official News Polls status & closing timestamp
-- Safe & idempotent: adds status and poll_ends_at to public.news
-- ============================================================

ALTER TABLE public.news
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS poll_ends_at TIMESTAMPTZ;

NOTIFY pgrst, 'reload schema';
