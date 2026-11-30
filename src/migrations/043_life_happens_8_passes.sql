-- Migration 043: Increase monthly Life Happens Pass allowance to 8 per month
-- 1. Set default balance for newly created profiles to 8.
-- 2. Immediately bump existing users for the current calendar month to
--    GREATEST(existing balance, 8 - passes already used this month)
--    and stamp last_free_pass_month to the current YYYY-MM.

ALTER TABLE public.profiles
  ALTER COLUMN life_happens_passes SET DEFAULT 8;

WITH current_month_usage AS (
  SELECT
    user_id,
    COUNT(*)::INTEGER AS used_this_month
  FROM public.life_happens_redemptions
  WHERE to_char(missed_date, 'YYYY-MM') = to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM')
  GROUP BY user_id
)
UPDATE public.profiles p
SET
  life_happens_passes = GREATEST(
    COALESCE(p.life_happens_passes, 0),
    GREATEST(0, 8 - COALESCE(u.used_this_month, 0))
  ),
  last_free_pass_month = to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM')
FROM (
  SELECT id FROM public.profiles
) target
LEFT JOIN current_month_usage u ON u.user_id = target.id
WHERE p.id = target.id;
