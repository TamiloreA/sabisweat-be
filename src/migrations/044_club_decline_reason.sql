-- ============================================================
-- SabiSweat Migration 044: Add decline_reason to clubs
-- ============================================================
-- Stores the optional administrator reason when a club is declined
-- via PATCH /admin/clubs/:id/status (status = 'declined' -> DB 'rejected').
-- Preserves existing public.club_status ENUM ('pending', 'approved', 'rejected')
-- so all mobile queries remain 100% backwards-compatible.

ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS decline_reason TEXT;

NOTIFY pgrst, 'reload schema';
