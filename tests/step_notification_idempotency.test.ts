/**
 * Tests for Push Notification Deduplication, Cron Overlap Guard,
 * Per-User Daily Idempotency, and Device/Token Deduplication.
 */

import { supabase } from '../src/config/database';
import * as expoPushService from '../src/services/expoPushService';
import * as deviceService from '../src/services/deviceService';
import * as preferenceService from '../src/services/preferenceService';
import * as notificationEventService from '../src/services/notificationEventService';
import {
  clearInProcessIdempotencyCacheForTests,
  dispatchNotification,
} from '../src/services/notificationDispatcher';
import {
  buildStepReminderIdempotencyKey,
  evaluateAndSendStepReminder,
} from '../src/services/stepNotificationService';
import { runAllCronTasks } from '../src/services/notificationCronService';
import type { UserDeviceRow } from '../src/models/notificationModel';

function makeDevice(overrides: Partial<UserDeviceRow> = {}): UserDeviceRow {
  return {
    id: overrides.id ?? 'dev-row-1',
    user_id: overrides.user_id ?? 'user-1',
    expo_push_token: overrides.expo_push_token ?? 'ExponentPushToken[token-aaa]',
    platform: overrides.platform ?? 'ios',
    device_id: overrides.device_id ?? 'physical-iphone-1',
    device_name: 'iPhone',
    app_id: 'com.sabisweat.app',
    app_version: '1.0.0',
    expo_project_id: 'proj-1',
    environment: 'production',
    timezone: 'Africa/Lagos',
    locale: 'en-US',
    notifications_enabled: true,
    is_active: true,
    invalidated_at: null,
    invalidation_reason: null,
    last_seen_at: overrides.last_seen_at ?? '2026-12-01T10:00:00.000Z',
    created_at: '2026-11-01T10:00:00.000Z',
    updated_at: overrides.updated_at ?? '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Push Notification Idempotency & Deduplication', () => {
  beforeEach(() => {
    clearInProcessIdempotencyCacheForTests();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    clearInProcessIdempotencyCacheForTests();
  });

  describe('1. Per-User Daily Step Idempotency (push_only)', () => {
    it('builds deterministic keys per (user_id, local_date, milestone_type)', () => {
      expect(buildStepReminderIdempotencyKey('u1', '2026-12-01', 'morning')).toBe(
        'step_reminder:u1:2026-12-01:morning'
      );
      expect(buildStepReminderIdempotencyKey('u1', '2026-12-01', 'afternoon')).toBe(
        'step_reminder:u1:2026-12-01:afternoon'
      );
      expect(buildStepReminderIdempotencyKey('u1', '2026-12-01', 'evening')).toBe(
        'step_reminder:u1:2026-12-01:evening'
      );
      expect(buildStepReminderIdempotencyKey('u1', '2026-12-01', 'near_goal')).toBe(
        'step_reminder:u1:2026-12-01:near_goal'
      );
    });

    it('suppresses duplicate push_only step notification 1 minute apart even if delivery attempt log is empty', async () => {
      jest.spyOn(preferenceService, 'isPushCategoryEnabled').mockResolvedValue(true);
      jest.spyOn(deviceService, 'getActiveDevicesForUser').mockResolvedValue([makeDevice()]);

      const sendPushSpy = jest
        .spyOn(expoPushService, 'sendPushChunked')
        .mockResolvedValue([
          {
            message: { to: 'ExponentPushToken[token-aaa]', title: 't', body: 'b' },
            ticket: { status: 'ok', id: 'ticket-1' },
          },
        ]);

      const claimedKeys = new Set<string>();
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'notification_idempotency_keys') {
          return {
            insert: jest.fn().mockImplementation(async (row: any) => {
              const k = `${row.user_id}:${row.idempotency_key}`;
              if (claimedKeys.has(k)) {
                return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
              }
              claimedKeys.add(k);
              return { error: null };
            }),
          } as any;
        }
        if (table === 'notification_delivery_attempts') {
          return {
            insert: jest.fn().mockResolvedValue({ error: null }),
          } as any;
        }
        return {} as any;
      });

      const key = buildStepReminderIdempotencyKey('user-1', '2026-12-01', 'afternoon');

      // First tick (e.g. 14:00)
      const first = await dispatchNotification({
        userId: 'user-1',
        type: 'DAILY_STEP_REMINDER',
        title: '354 steps to halfway',
        body: "You've logged 146 so far today.",
        channel: 'push_only',
        idempotencyKey: key,
      });

      // Second tick 1 minute later (e.g. 14:01) — even if another container (cleared memory cache)
      clearInProcessIdempotencyCacheForTests();
      const second = await dispatchNotification({
        userId: 'user-1',
        type: 'DAILY_STEP_REMINDER',
        title: '354 steps to halfway',
        body: "You've logged 146 so far today.",
        channel: 'push_only',
        idempotencyKey: key,
      });

      expect(first.pushTicketsCount).toBe(1);
      expect(second.pushAttempts).toBe(0);
      expect(second.pushTicketsCount).toBe(0);
      expect(sendPushSpy).toHaveBeenCalledTimes(1);
    });

    it('falls back gracefully to notification_delivery_attempts when migration 045 table is not yet present', async () => {
      jest.spyOn(preferenceService, 'isPushCategoryEnabled').mockResolvedValue(true);
      jest.spyOn(deviceService, 'getActiveDevicesForUser').mockResolvedValue([makeDevice()]);

      const sendPushSpy = jest
        .spyOn(expoPushService, 'sendPushChunked')
        .mockResolvedValue([
          {
            message: { to: 'ExponentPushToken[token-aaa]', title: 't', body: 'b' },
            ticket: { status: 'ok', id: 'ticket-fallback' },
          },
        ]);

      const attemptRows: any[] = [];
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'notification_idempotency_keys') {
          return {
            insert: jest.fn().mockResolvedValue({
              error: { code: '42P01', message: 'relation "notification_idempotency_keys" does not exist' },
            }),
          } as any;
        }
        if (table === 'notification_delivery_attempts') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockReturnValue({
                    limit: jest.fn().mockImplementation(async () => ({
                      data: attemptRows,
                      error: null,
                    })),
                  }),
                }),
              }),
            }),
            insert: jest.fn().mockImplementation(async (row: any) => {
              attemptRows.push(row);
              return { error: null };
            }),
          } as any;
        }
        return {} as any;
      });

      const key = buildStepReminderIdempotencyKey('user-1', '2026-12-01', 'morning');

      const r1 = await dispatchNotification({
        userId: 'user-1',
        type: 'DAILY_STEP_REMINDER',
        title: '354 steps to halfway',
        body: "You've logged 146 so far today.",
        channel: 'push_only',
        idempotencyKey: key,
      });

      // Simulate second worker container (fresh memory) hitting same key
      clearInProcessIdempotencyCacheForTests();
      const r2 = await dispatchNotification({
        userId: 'user-1',
        type: 'DAILY_STEP_REMINDER',
        title: '354 steps to halfway',
        body: "You've logged 146 so far today.",
        channel: 'push_only',
        idempotencyKey: key,
      });

      expect(r1.pushTicketsCount).toBe(1);
      expect(r2.pushTicketsCount).toBe(0);
      expect(sendPushSpy).toHaveBeenCalledTimes(1);
    });

    it('blocks concurrent in-flight evaluateAndSendStepReminder calls for the same user and slot', async () => {
      jest.spyOn(preferenceService, 'isPushCategoryEnabled').mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(true), 25))
      );
      jest.spyOn(preferenceService, 'getPreferences').mockResolvedValue({
        categories: { DAILY_STEP_REMINDER: true },
        emailCategories: {},
        quietHours: { enabled: false, start: '22:00', end: '07:00' },
        dailyCap: 10,
      });

      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'profiles') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({
                  data: { first_name: 'Tami', step_goal: 1000 },
                  error: null,
                }),
              }),
            }),
          } as any;
        }
        if (table === 'daily_steps') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { steps: 146, synced_at: '2026-12-01T13:55:00Z' },
                    error: null,
                  }),
                }),
              }),
            }),
          } as any;
        }
        if (table === 'notification_delivery_attempts') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  order: jest.fn().mockReturnValue({
                    limit: jest.fn().mockResolvedValue({ data: [], error: null }),
                  }),
                }),
              }),
            }),
            insert: jest.fn().mockResolvedValue({ error: null }),
          } as any;
        }
        if (table === 'notification_idempotency_keys') {
          return {
            insert: jest.fn().mockResolvedValue({ error: null }),
          } as any;
        }
        return {} as any;
      });

      jest.spyOn(deviceService, 'getActiveDevicesForUser').mockResolvedValue([makeDevice()]);
      const sendPushSpy = jest.spyOn(expoPushService, 'sendPushChunked').mockResolvedValue([
        {
          message: { to: 'ExponentPushToken[token-aaa]', title: 't', body: 'b' },
          ticket: { status: 'ok', id: 't-concurrent' },
        },
      ]);

      const commonArgs = {
        userId: 'user-race',
        trigger: 'checkin' as const,
        slot: 'afternoon' as const,
        localDateStr: '2026-12-01',
        localHour: 14,
        localMinute: 0,
        locale: 'en-US',
        now: new Date('2026-12-01T14:00:00Z'),
      };

      const [resA, resB] = await Promise.all([
        evaluateAndSendStepReminder(commonArgs),
        evaluateAndSendStepReminder(commonArgs),
      ]);

      const sentCount = [resA, resB].filter((r) => r.sent).length;
      const blockedReasons = [resA, resB].filter((r) => !r.sent).map((r) => r.reason);

      expect(sentCount).toBe(1);
      expect(blockedReasons).toContain('in_flight_duplicate');
      expect(sendPushSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('2. Scheduler / Worker Overlap Guard (runAllCronTasks)', () => {
    it('skips an overlapping cron run while a previous cycle is still executing', async () => {
      let releaseFirstCycle!: () => void;
      const slowStepCheckIn = new Promise<{ evaluated: number; sent: number }>((resolve) => {
        releaseFirstCycle = () => resolve({ evaluated: 1, sent: 1 });
      });

      const stepCheckInSpy = jest
        .spyOn(notificationEventService, 'processStepCheckInJob')
        .mockReturnValueOnce(slowStepCheckIn);
      jest
        .spyOn(notificationEventService, 'processChallengeEndingSoonJob')
        .mockResolvedValue({ challengesChecked: 0, sent: 0 });
      jest
        .spyOn(notificationEventService, 'processChallengeWinnerSelectionJob')
        .mockResolvedValue({ challengesChecked: 0, winnersSelected: 0 });
      jest
        .spyOn(notificationEventService, 'processWeeklyReportReadyJob')
        .mockResolvedValue({ evaluated: 0, sent: 0 });

      jest.spyOn(supabase, 'from').mockReturnValue({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            lte: jest.fn().mockReturnValue({
              order: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
            eq: jest.fn().mockReturnValue({
              not: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        }),
      } as any);

      const firstRunPromise = runAllCronTasks(new Date('2026-12-01T14:00:00Z'));
      // Overlap call arrives while firstRunPromise is still pending
      const overlappingResult = await runAllCronTasks(new Date('2026-12-01T14:01:00Z'));

      expect(overlappingResult.skippedOverlap).toBe(true);
      expect(stepCheckInSpy).toHaveBeenCalledTimes(1);

      releaseFirstCycle();
      const firstResult = await firstRunPromise;
      expect(firstResult.skippedOverlap).toBeUndefined();
      expect(firstResult.stepCheckIns).toEqual({ evaluated: 1, sent: 1 });
    });
  });

  describe('3. Device & Push Token Deduplication', () => {
    it('deduplicates active devices by expo_push_token and physical device_id keeping the most recently seen', () => {
      const devices: UserDeviceRow[] = [
        // Stale rotated token on same physical phone
        makeDevice({
          id: 'old-row',
          device_id: 'iphone-15-pro',
          expo_push_token: 'ExponentPushToken[old-token]',
          last_seen_at: '2026-11-29T08:00:00.000Z',
        }),
        // Newest token on same physical phone
        makeDevice({
          id: 'new-row',
          device_id: 'iphone-15-pro',
          expo_push_token: 'ExponentPushToken[new-token]',
          last_seen_at: '2026-12-01T12:00:00.000Z',
        }),
        // Duplicate of newest token with a different device_id (reinstall edge case)
        makeDevice({
          id: 'dup-token-row',
          device_id: 'iphone-15-pro-reinstalled',
          expo_push_token: 'ExponentPushToken[new-token]',
          last_seen_at: '2026-12-01T11:00:00.000Z',
        }),
        // Legitimate second device (iPad)
        makeDevice({
          id: 'ipad-row',
          device_id: 'ipad-air',
          expo_push_token: 'ExponentPushToken[ipad-token]',
          last_seen_at: '2026-12-01T09:00:00.000Z',
        }),
      ];

      const deduped = deviceService.deduplicateActiveDevices(devices);
      expect(deduped.map((d) => d.id)).toEqual(['new-row', 'ipad-row']);
    });

    it('deactivates stale active tokens for the same (user_id, device_id) on registerDevice', async () => {
      const updateCalls: Array<{ payload: any; filters: string[] }> = [];

      jest.spyOn(supabase, 'from').mockImplementation(() => {
        return {
          update: jest.fn().mockImplementation((payload: any) => {
            const filters: string[] = [];
            const chain: any = {
              eq: jest.fn().mockImplementation((col: string, val: any) => {
                filters.push(`${col}=${val}`);
                return chain;
              }),
              neq: jest.fn().mockImplementation((col: string, val: any) => {
                filters.push(`${col}!=${val}`);
                return chain;
              }),
              then: (resolve: any) => {
                updateCalls.push({ payload, filters });
                return Promise.resolve({ error: null }).then(resolve);
              },
            };
            return chain;
          }),
          upsert: jest.fn().mockReturnValue({
            select: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: makeDevice({
                  device_id: 'iphone-15',
                  expo_push_token: 'ExponentPushToken[fresh-token-12345]',
                }),
                error: null,
              }),
            }),
          }),
        } as any;
      });

      await deviceService.registerDevice('user-1', {
        token: 'ExponentPushToken[fresh-token-12345]',
        platform: 'ios',
        deviceId: 'iphone-15',
      });

      expect(
        updateCalls.some(
          (c) =>
            c.payload.invalidation_reason === 'rotated_token_on_same_device' &&
            c.filters.includes('user_id=user-1') &&
            c.filters.includes('device_id=iphone-15') &&
            c.filters.includes('expo_push_token!=ExponentPushToken[fresh-token-12345]')
        )
      ).toBe(true);
    });
  });
});
