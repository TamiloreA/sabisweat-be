-- ============================================================
-- SabiSweat Migration 046: Add featured flags to challenges and clubs
-- ============================================================
-- Allows administrators to mark active/upcoming challenges and approved clubs
-- as featured for prioritized display in the mobile app Discover tabs.

ALTER TABLE public.challenges
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS featured_at TIMESTAMPTZ;

ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS featured_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_challenges_is_featured
  ON public.challenges (featured_at DESC)
  WHERE is_featured = TRUE;

CREATE INDEX IF NOT EXISTS idx_clubs_is_featured
  ON public.clubs (featured_at DESC)
  WHERE is_featured = TRUE;

NOTIFY pgrst, 'reload schema';
