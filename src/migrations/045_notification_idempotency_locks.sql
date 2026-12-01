-- ============================================================
-- SabiSweat Migration 045: Atomic Notification Idempotency & Device Dedup Indexes
-- ============================================================
-- 1. Provides an atomic DB-level unique lock per (user_id, idempotency_key)
--    so concurrent cron workers, multi-instance deployments, and push_only
--    daily step reminders can never dispatch duplicates.
-- 2. Adds an index on active user_devices(user_id, device_id) to speed up
--    stale token deactivation when a user reinstalls or switches builds.

CREATE TABLE IF NOT EXISTS public.notification_idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    type VARCHAR(100) NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_notification_idempotency_user_key UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_notification_idempotency_created_at
    ON public.notification_idempotency_keys (created_at);

CREATE INDEX IF NOT EXISTS idx_user_devices_user_device_active
    ON public.user_devices (user_id, device_id)
    WHERE is_active = TRUE AND device_id IS NOT NULL;

ALTER TABLE public.notification_idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access notification_idempotency_keys"
    ON public.notification_idempotency_keys;
CREATE POLICY "Service role full access notification_idempotency_keys"
    ON public.notification_idempotency_keys
    FOR ALL
    USING (true)
    WITH CHECK (true);

GRANT ALL ON TABLE public.notification_idempotency_keys TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
