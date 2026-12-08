-- ============================================================
-- SabiSweat: Optional author attribution on News / Announcements
-- Safe & idempotent: adds author_name and created_by to public.news
-- ============================================================

ALTER TABLE public.news
  ADD COLUMN IF NOT EXISTS author_name TEXT,
  ADD COLUMN IF NOT EXISTS created_by UUID;

NOTIFY pgrst, 'reload schema';
