/**
 * Notification Dispatcher
 * Coordinates in-app creation, unread badge calculation, preference checks,
 * Expo push dispatch, Resend email dispatch, and delivery attempt logging.
 */

import { supabase } from '../config/database';
import {
  DispatchNotificationInput,
  DispatchResult,
  ExpoPushMessage,
} from '../models/notificationModel';
import { createInAppNotification, getUnreadCount } from './inboxService';
import { deduplicateActiveDevices, getActiveDevicesForUser } from './deviceService';
import { isPushCategoryEnabled, isEmailCategoryEnabled } from './preferenceService';
import { sendPushChunked } from './expoPushService';
import { sendEmail } from './resendEmailService';

const TABLE_ATTEMPTS = 'notification_delivery_attempts';
const TABLE_IDEMPOTENCY_KEYS = 'notification_idempotency_keys';
const PUSH_DATA_IMAGE_KEYS = ['image', 'imageUrl', 'image_url', 'mediaUrl'] as const;
const IN_PROCESS_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// In-process atomic guard (prevents same-container races & works even before migration 045)
const inProcessClaimedIdempotencyKeys = new Map<string, number>();

export function clearInProcessIdempotencyCacheForTests(): void {
  inProcessClaimedIdempotencyKeys.clear();
}

function pruneExpiredInProcessClaims(nowMs: number): void {
  if (inProcessClaimedIdempotencyKeys.size < 200) return;
  for (const [k, expiresAt] of inProcessClaimedIdempotencyKeys.entries()) {
    if (expiresAt <= nowMs) {
      inProcessClaimedIdempotencyKeys.delete(k);
    }
  }
}

/**
 * Atomically claims an idempotency key per (userId, idempotencyKey) BEFORE dispatching to Expo.
 * Layer 1: Synchronous in-process Map lock (blocks overlapping ticks/concurrent requests in same container).
 * Layer 2: Postgres UNIQUE(user_id, idempotency_key) INSERT on `notification_idempotency_keys`
 *          (blocks multi-instance / Render rolling deploy races).
 * Fallback (if migration 045 has not yet been applied): checks `notification_delivery_attempts`.
 */
export async function claimNotificationIdempotencyKey(
  userId: string,
  idempotencyKey: string,
  type: string,
  metadata: Record<string, any> = {}
): Promise<{ claimed: boolean; persistedInDb: boolean }> {
  const nowMs = Date.now();
  pruneExpiredInProcessClaims(nowMs);

  const memKey = `${userId}:${idempotencyKey}`;
  const existingExpiry = inProcessClaimedIdempotencyKeys.get(memKey);
  if (existingExpiry && existingExpiry > nowMs) {
    return { claimed: false, persistedInDb: false };
  }

  // Synchronously reserve in-process before any await to eliminate TOCTOU races
  inProcessClaimedIdempotencyKeys.set(memKey, nowMs + IN_PROCESS_IDEMPOTENCY_TTL_MS);

  try {
    const tableRef = supabase.from(TABLE_IDEMPOTENCY_KEYS);
    if (!tableRef || typeof (tableRef as any).insert !== 'function') {
      // Unmocked table in legacy unit tests: keep in-process claim
      return { claimed: true, persistedInDb: false };
    }

    const { error } = await tableRef.insert({
      user_id: userId,
      idempotency_key: idempotencyKey,
      type,
      metadata,
      created_at: new Date(nowMs).toISOString(),
    });

    if (!error) {
      return { claimed: true, persistedInDb: true };
    }

    // PostgreSQL unique_violation: another worker/run already claimed this exact notification
    if (
      error.code === '23505' ||
      String(error.message || '').toLowerCase().includes('duplicate key')
    ) {
      return { claimed: false, persistedInDb: true };
    }

    // Fallback when migration 045 table does not exist yet: check recent delivery attempts
    if (error.code === '42P01' || error.code === 'PGRST205') {
      const attemptsTable = supabase.from(TABLE_ATTEMPTS);
      if (attemptsTable && typeof (attemptsTable as any).select === 'function') {
        const { data: recentAttempts } = await attemptsTable
          .select('status, payload_summary')
          .eq('user_id', userId)
          .eq('channel', 'push')
          .order('created_at', { ascending: false })
          .limit(50);

        const alreadyDelivered = (recentAttempts ?? []).some((row: any) => {
          if (row.status === 'failed') return false;
          const summary = row.payload_summary;
          if (!summary || typeof summary !== 'object') return false;
          return (
            summary.idempotencyKey === idempotencyKey ||
            summary.stepReminder?.idempotencyKey === idempotencyKey
          );
        });

        if (alreadyDelivered) {
          return { claimed: false, persistedInDb: false };
        }
      }
      return { claimed: true, persistedInDb: false };
    }

    console.warn('[dispatcher] Idempotency claim warning:', error.message || error);
    return { claimed: true, persistedInDb: false };
  } catch (err) {
    console.warn('[dispatcher] Idempotency claim exception (falling back to in-process lock):', err);
    return { claimed: true, persistedInDb: false };
  }
}

async function releaseNotificationIdempotencyKey(
  userId: string,
  idempotencyKey: string,
  persistedInDb: boolean
): Promise<void> {
  inProcessClaimedIdempotencyKeys.delete(`${userId}:${idempotencyKey}`);
  if (!persistedInDb) return;

  try {
    const tableRef = supabase.from(TABLE_IDEMPOTENCY_KEYS);
    if (tableRef && typeof (tableRef as any).delete === 'function') {
      await tableRef.delete().eq('user_id', userId).eq('idempotency_key', idempotencyKey);
    }
  } catch (err) {
    console.warn('[dispatcher] Failed to release unused idempotency claim:', err);
  }
}

export interface RichImagePayloadSources {
  imageUrl?: unknown;
  image?: unknown;
  image_url?: unknown;
  mediaUrl?: unknown;
  richContent?: { image?: unknown } | null;
  fcm_options?: { image?: unknown } | null;
  data?: Record<string, any> | null;
}

/**
 * Validates that a candidate push image URL is a well-formed HTTPS URL.
 * Rejects empty values, cleartext http:// URLs, and inline data:image/ base64 strings
 * (which cannot be fetched by the iOS Notification Service Extension and risk APNs MessageTooBig).
 */
export function isValidHttpsImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolves the first valid HTTPS image URL from supported top-level and data payload keys.
 */
export function resolveRichPushImageUrl(sources: RichImagePayloadSources): string | undefined {
  const candidates: unknown[] = [
    sources.richContent?.image,
    sources.imageUrl,
    sources.image,
    sources.image_url,
    sources.mediaUrl,
    sources.fcm_options?.image,
    sources.data?.imageUrl,
    sources.data?.image,
    sources.data?.image_url,
    sources.data?.mediaUrl,
  ];

  for (const candidate of candidates) {
    if (isValidHttpsImageUrl(candidate)) {
      return candidate.trim();
    }
  }

  return undefined;
}

/**
 * Sanitizes push data image fields (removing non-HTTPS/base64 values that cannot be used in push)
 * and attaches Expo rich image fields (`mutableContent: true`, `richContent: { image }`, `data.imageUrl`)
 * strictly when a valid HTTPS image URL is present.
 */
export function applyRichPushImage(
  msg: ExpoPushMessage,
  httpsImageUrl?: string
): ExpoPushMessage {
  const sanitizedData: Record<string, any> = { ...(msg.data || {}) };

  for (const key of PUSH_DATA_IMAGE_KEYS) {
    if (key in sanitizedData && !isValidHttpsImageUrl(sanitizedData[key])) {
      delete sanitizedData[key];
    }
  }

  if (httpsImageUrl && isValidHttpsImageUrl(httpsImageUrl)) {
    const cleanUrl = httpsImageUrl.trim();
    sanitizedData.imageUrl = cleanUrl;
    msg.data = sanitizedData;
    msg.mutableContent = true;
    msg.richContent = { image: cleanUrl };
  } else {
    msg.data = sanitizedData;
    delete msg.mutableContent;
    delete msg.richContent;
  }

  return msg;
}

/**
 * Dispatches a notification across applicable channels (in-app, push, email)
 */
export async function dispatchNotification(
  input: DispatchNotificationInput
): Promise<DispatchResult> {
  const {
    userId,
    type,
    title,
    body,
    imageUrl,
    data = {},
    channel = 'all',
    idempotencyKey,
    expiresAt,
    emailSubject,
    emailHtml,
  } = input;

  const result: DispatchResult = {
    inAppCreated: false,
    unreadCount: 0,
    pushAttempts: 0,
    pushTicketsCount: 0,
    emailSent: false,
    errors: [],
  };

  const richPushImageUrl = resolveRichPushImageUrl({ imageUrl, data });

  // 0. Atomic pre-send idempotency claim for ALL channels (including push_only)
  let idempotencyClaim: { claimed: boolean; persistedInDb: boolean } | null = null;
  if (idempotencyKey) {
    idempotencyClaim = await claimNotificationIdempotencyKey(
      userId,
      idempotencyKey,
      type,
      data?.stepReminderMeta ? { stepReminder: data.stepReminderMeta } : {}
    );

    if (!idempotencyClaim.claimed) {
      console.log(`[dispatcher] Duplicate notification suppressed via idempotency lock: ${idempotencyKey}`);
      return result;
    }
  }

  // 1. Create In-App Notification (unless channel is email-only or push_only)
  let notificationId: string | undefined;
  if (channel === 'all' || channel === 'in_app' || channel === 'push') {
    try {
      const { notification, isNew } = await createInAppNotification({
        userId,
        type,
        title,
        body,
        description: body,
        imageUrl: imageUrl ?? richPushImageUrl,
        data,
        expiresAt,
        idempotencyKey,
      });

      notificationId = notification.id;
      result.inAppCreated = isNew;
      result.notificationId = notificationId;

      // If notification already exists for this idempotency key, suppress duplicate push and email
      if (!isNew) {
        console.log(`[dispatcher] Idempotent notification already dispatched: ${idempotencyKey}`);
        return result;
      }
    } catch (err: any) {
      console.error('[dispatcher] Failed to create in-app notification:', err);
      result.errors?.push(`In-App error: ${err?.message || err}`);
    }
  }

  // 2. Compute Authoritative Unread Count for Badge
  if (channel !== 'push_only') {
    const unreadMeta = await getUnreadCount(userId);
    result.unreadCount = unreadMeta.unreadCount;
  }

  // 3. Dispatch Push Notification (if channel allows)
  if (channel === 'all' || channel === 'push' || channel === 'push_only') {
    const isPushEnabled = await isPushCategoryEnabled(userId, type);

    const dataPayload: Record<string, any> = data || {};
    const { stepReminderMeta, ...publicDataPayload } = dataPayload;

    if (isPushEnabled) {
      const activeDevices = deduplicateActiveDevices(await getActiveDevicesForUser(userId));

      if (activeDevices.length > 0) {
        const pushMessages: ExpoPushMessage[] = activeDevices.map((device) => {
          const msg: ExpoPushMessage = {
            to: device.expo_push_token,
            title,
            body,
            sound: 'default',
            priority: 'high',
            channelId: 'default',
            data: {
              ...publicDataPayload,
              ...(notificationId ? { notificationId } : (publicDataPayload.notificationId ? { notificationId: publicDataPayload.notificationId } : {})),
              type,
              screen: publicDataPayload.screen,
              params: publicDataPayload.params,
              deepLink: publicDataPayload.deepLink,
            },
          };

          if (channel !== 'push_only') {
            msg.badge = result.unreadCount; // Authoritative badge count
          }

          return applyRichPushImage(msg, richPushImageUrl);
        });

        const sendResults = await sendPushChunked(pushMessages);
        result.pushAttempts = sendResults.length;

        // Record delivery attempts in database
        for (let i = 0; i < sendResults.length; i++) {
          const { ticket } = sendResults[i];
          const device = activeDevices[i];

          const isAccepted = ticket.status === 'ok';
          if (isAccepted) result.pushTicketsCount++;

          const attemptPayload = {
            notification_id: notificationId || null,
            user_id: userId,
            device_id: device.id,
            channel: 'push',
            provider: 'expo',
            provider_ticket_id: ticket.id || null,
            status: isAccepted ? 'ticket_accepted' : 'failed',
            attempt_count: 1,
            error_code: ticket.details?.error || null,
            error_message: ticket.message || null,
            payload_summary: {
              token: device.expo_push_token.slice(0, 20) + '...',
              platform: device.platform,
              ...(idempotencyKey ? { idempotencyKey } : {}),
              ...(channel !== 'push_only' ? { badge: result.unreadCount } : {}),
              ...(stepReminderMeta ? { stepReminder: stepReminderMeta } : {}),
            },
            created_at: new Date().toISOString(),
          };

          try {
            const { error: insertErr } = await supabase.from(TABLE_ATTEMPTS).insert(attemptPayload);
            if (insertErr) {
              console.warn('[dispatcher] Push delivery attempt log insert error:', insertErr.message || insertErr);
            }
          } catch (dbErr) {
            console.warn('[dispatcher] Could not save push delivery attempt log:', dbErr);
          }
        }
      } else if (channel === 'push_only' && idempotencyKey && idempotencyClaim) {
        // User had no active devices at all — release the claim so they can receive it if they register one later
        await releaseNotificationIdempotencyKey(userId, idempotencyKey, idempotencyClaim.persistedInDb);
      }
    } else {
      if (channel === 'push_only' && idempotencyKey && idempotencyClaim) {
        await releaseNotificationIdempotencyKey(userId, idempotencyKey, idempotencyClaim.persistedInDb);
      }
      console.log(`[dispatcher] Push skipped for user ${userId} (category ${type} disabled)`);
    }
  }

  // 4. Dispatch Email (if channel is email or all with email template)
  if ((channel === 'all' || channel === 'email') && emailSubject && emailHtml) {
    const isEmailEnabled = await isEmailCategoryEnabled(userId, type);

    if (isEmailEnabled) {
      // Fetch user email from profiles
      const { data: profile } = await supabase
        .from('profiles')
        .select('email, first_name')
        .eq('id', userId)
        .single();

      if (profile?.email) {
        const emailResult = await sendEmail({
          to: profile.email,
          subject: emailSubject,
          html: emailHtml,
          category: type,
          idempotencyKey: idempotencyKey ? `${idempotencyKey}:email` : undefined,
        });

        result.emailSent = emailResult.success;

        try {
          await supabase.from(TABLE_ATTEMPTS).insert({
            notification_id: notificationId || null,
            user_id: userId,
            channel: 'email',
            provider: 'resend',
            provider_ticket_id: emailResult.id || null,
            status: emailResult.success ? 'submitted' : 'failed',
            attempt_count: 1,
            error_message: emailResult.error || null,
            payload_summary: { recipient: profile.email, subject: emailSubject },
            created_at: new Date().toISOString(),
          });
        } catch (dbErr) {
          console.warn('[dispatcher] Could not save email delivery attempt log:', dbErr);
        }
      }
    }
  }

  return result;
}
