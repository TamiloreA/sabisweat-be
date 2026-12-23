-- Migration 049: Support multiple challenge winners (e.g. 2 winners for Feel It Step Challenge)

ALTER TABLE public.challenges
  ADD COLUMN IF NOT EXISTS winner_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS winner_user_ids UUID[] NOT NULL DEFAULT '{}';

UPDATE public.challenges
SET winner_user_ids = ARRAY[winner_user_id]
WHERE winner_user_id IS NOT NULL
  AND (winner_user_ids IS NULL OR cardinality(winner_user_ids) = 0);

-- Feel It Step Challenge awards 2 random winners
UPDATE public.challenges
SET winner_count = 2
WHERE id = '20680bf4-4b36-4bd4-84ca-50a11bec44fc';
