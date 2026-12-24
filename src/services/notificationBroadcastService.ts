import { supabase } from '../config/database';
import { NotificationChannel } from '../models/notificationModel';
import { dispatchNotification } from './notificationDispatcher';

export type BroadcastChannel = NotificationChannel | 'all';

const TABLE_PROFILES = 'profiles';
const TABLE_USER_DEVICES = 'user_devices';
const PAGE_SIZE = 1000;
const DEFAULT_CONCURRENCY = 25;
const MAX_CONCURRENCY = 50;

export const VALID_NOTIFICATION_CHANNELS: readonly BroadcastChannel[] = [
  'all',
  'push',
  'in_app',
  'email',
  'push_only',
] as const;

export interface BroadcastNotificationInput {
  type: string;
  title: string;
  body: string;
  imageUrl?: string;
  data?: Record<string, any>;
  channel?: BroadcastChannel;
  emailSubject?: string;
  emailHtml?: string;
  idempotencyKey?: string;
  dryRun?: boolean;
  concurrency?: number;
}

export interface BroadcastDispatchResult {
  dryRun: boolean;
  targetUsers: number;
  processedUsers: number;
  inAppCreated: number;
  pushAttempts: number;
  pushTicketsSent: number;
  emailsSent: number;
  failedUsers: number;
  sampleErrors: string[];
}

/**
 * Fetches all target user IDs, paginating past PostgREST's 1,000-row limit.
 * For `push_only`, targets users who have at least one active device row;
 * otherwise targets all registered user profiles so in-app notifications reach everyone.
 */
export async function fetchAllBroadcastUserIds(
  channel: BroadcastChannel = 'all'
): Promise<string[]> {
  const seen = new Set<string>();
  const userIds: string[] = [];
  let offset = 0;

  while (true) {
    const to = offset + PAGE_SIZE - 1;

    if (channel === 'push_only') {
      const { data, error } = await supabase
        .from(TABLE_USER_DEVICES)
        .select('user_id')
        .eq('is_active', true)
        .order('user_id', { ascending: true })
        .range(offset, to);

      if (error) throw error;
      const rows = data ?? [];
      for (const row of rows) {
        if (typeof row.user_id === 'string' && row.user_id && !seen.has(row.user_id)) {
          seen.add(row.user_id);
          userIds.push(row.user_id);
        }
      }
      if (rows.length < PAGE_SIZE) break;
    } else {
      const { data, error } = await supabase
        .from(TABLE_PROFILES)
        .select('id')
        .order('id', { ascending: true })
        .range(offset, to);

      if (error) throw error;
      const rows = data ?? [];
      for (const row of rows) {
        if (typeof row.id === 'string' && row.id && !seen.has(row.id)) {
          seen.add(row.id);
          userIds.push(row.id);
        }
      }
      if (rows.length < PAGE_SIZE) break;
    }

    offset += PAGE_SIZE;
  }

  return userIds;
}

/**
 * Dispatches a notification across all target users in bounded parallel batches.
 */
export async function dispatchNotificationToAllUsers(
  input: BroadcastNotificationInput,
  preloadedUserIds?: string[]
): Promise<BroadcastDispatchResult> {
  const channel: BroadcastChannel = input.channel || 'all';
  const userIds = preloadedUserIds ?? (await fetchAllBroadcastUserIds(channel));

  const summary: BroadcastDispatchResult = {
    dryRun: Boolean(input.dryRun),
    targetUsers: userIds.length,
    processedUsers: 0,
    inAppCreated: 0,
    pushAttempts: 0,
    pushTicketsSent: 0,
    emailsSent: 0,
    failedUsers: 0,
    sampleErrors: [],
  };

  if (input.dryRun || userIds.length === 0) {
    return summary;
  }

  const rawConcurrency = Number(input.concurrency);
  const concurrency =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.min(MAX_CONCURRENCY, Math.floor(rawConcurrency))
      : DEFAULT_CONCURRENCY;

  const cleanKeyPrefix =
    typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim()
      : undefined;

  for (let i = 0; i < userIds.length; i += concurrency) {
    const batch = userIds.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      batch.map((userId) =>
        dispatchNotification({
          userId,
          type: input.type,
          title: input.title,
          body: input.body,
          imageUrl: input.imageUrl,
          data: input.data || {},
          channel,
          idempotencyKey: cleanKeyPrefix ? `${cleanKeyPrefix}:${userId}` : undefined,
          emailSubject: input.emailSubject,
          emailHtml: input.emailHtml,
        })
      )
    );

    for (let j = 0; j < settled.length; j++) {
      const outcome = settled[j];
      const userId = batch[j];

      if (outcome.status === 'fulfilled') {
        summary.processedUsers++;
        if (outcome.value.inAppCreated) summary.inAppCreated++;
        summary.pushAttempts += outcome.value.pushAttempts || 0;
        summary.pushTicketsSent += outcome.value.pushTicketsCount || 0;
        if (outcome.value.emailSent) summary.emailsSent++;
      } else {
        summary.failedUsers++;
        if (summary.sampleErrors.length < 10) {
          summary.sampleErrors.push(
            `${userId}: ${outcome.reason?.message || String(outcome.reason)}`
          );
        }
      }
    }
  }

  return summary;
}
