import crypto from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import app from '../src/app';
import { supabase } from '../src/config/database';
import * as notificationDispatcher from '../src/services/notificationDispatcher';
import { fetchAllBroadcastUserIds } from '../src/services/notificationBroadcastService';

const TEST_JWT_SECRET = 'test-broadcast-notifications-jwt-secret';

function makeToken(isAdmin = false): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: isAdmin ? 'admin-broadcast-1' : 'user-normal-1',
      email: isAdmin ? 'admin@sabisweat.com' : 'user@sabisweat.com',
      app_metadata: isAdmin ? { is_admin: true, role: 'admin' } : {},
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TEST_JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `Bearer ${header}.${payload}.${sig}`;
}

describe('Broadcast Notifications (POST /admin/push/send-to-all & POST /notifications/broadcast)', () => {
  const originalJwtSecret = process.env.SUPABASE_JWT_SECRET;
  let server: http.Server;
  let baseUrl: string;

  beforeAll((done) => {
    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      done();
    });
  });

  afterAll((done) => {
    if (originalJwtSecret === undefined) {
      delete process.env.SUPABASE_JWT_SECRET;
    } else {
      process.env.SUPABASE_JWT_SECRET = originalJwtSecret;
    }
    server.close(done);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('paginates profiles past 1,000 rows and deduplicates multi-device push_only targets', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, i) => ({ id: `u-${i}` }));
    const secondPage = [{ id: 'u-1000' }, { id: 'u-1001' }, { id: 'u-999' }];

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            order: () => ({
              range: async (from: number) => ({
                data: from === 0 ? firstPage : secondPage,
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'user_devices') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                range: async () => ({
                  data: [
                    { user_id: 'u-1' },
                    { user_id: 'u-1' },
                    { user_id: 'u-2' },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const allProfileIds = await fetchAllBroadcastUserIds('all');
    expect(allProfileIds).toHaveLength(1002);
    expect(allProfileIds[0]).toBe('u-0');
    expect(allProfileIds[1001]).toBe('u-1001');

    const pushOnlyIds = await fetchAllBroadcastUserIds('push_only');
    expect(pushOnlyIds).toEqual(['u-1', 'u-2']);
  });

  it('enforces auth, admin role, and request validation on /admin/push/send-to-all', async () => {
    const unauthRes = await fetch(`${baseUrl}/admin/push/send-to-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Hi', body: 'World' }),
    });
    expect(unauthRes.status).toBe(401);

    const nonAdminRes = await fetch(`${baseUrl}/admin/push/send-to-all`, {
      method: 'POST',
      headers: {
        Authorization: makeToken(false),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Hi', body: 'World' }),
    });
    expect(nonAdminRes.status).toBe(403);

    const missingFieldsRes = await fetch(`${baseUrl}/admin/push/send-to-all`, {
      method: 'POST',
      headers: {
        Authorization: makeToken(true),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Only title' }),
    });
    expect(missingFieldsRes.status).toBe(400);

    const badChannelRes = await fetch(`${baseUrl}/admin/push/send-to-all`, {
      method: 'POST',
      headers: {
        Authorization: makeToken(true),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title: 'Hi', body: 'All', channel: 'sms' }),
    });
    expect(badChannelRes.status).toBe(400);
  });

  it('supports dryRun without dispatching notifications', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            order: () => ({
              range: async () => ({
                data: [{ id: 'u-1' }, { id: 'u-2' }, { id: 'u-3' }],
                error: null,
              }),
            }),
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const dispatchSpy = jest.spyOn(notificationDispatcher, 'dispatchNotification');

    const res = await fetch(`${baseUrl}/admin/push/send-to-all`, {
      method: 'POST',
      headers: {
        Authorization: makeToken(true),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Test Dry Run',
        body: 'Should only count target users',
        dryRun: true,
      }),
    });
    const json = (await res.json()) as any;

    expect(res.status).toBe(200);
    expect(json.totalUsers).toBe(3);
    expect(json.data.dryRun).toBe(true);
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('dispatches across all users with per-user idempotency keys, rich image resolution, and partial failure isolation', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            order: () => ({
              range: async () => ({
                data: [{ id: 'u-1' }, { id: 'u-2' }, { id: 'u-3' }],
                error: null,
              }),
            }),
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const dispatchSpy = jest
      .spyOn(notificationDispatcher, 'dispatchNotification')
      .mockImplementation(async (input) => {
        if (input.userId === 'u-2') {
          throw new Error('Simulated delivery failure');
        }
        return {
          inAppCreated: true,
          unreadCount: 1,
          pushAttempts: 1,
          pushTicketsCount: 1,
          emailSent: false,
          errors: [],
        };
      });

    const res = await fetch(`${baseUrl}/api/v1/admin/push/send-to-all`, {
      method: 'POST',
      headers: {
        Authorization: makeToken(true),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Feel It Challenge Live!',
        body: 'Reach 100,000 steps to enter the cash draw.',
        richContent: { image: 'https://cdn.sabisweat.com/banners/feel-it.jpg' },
        idempotencyKey: 'feel-it-launch-2026',
        data: { screen: 'ChallengeOverview', challengeId: 'ch-123' },
      }),
    });
    const json = (await res.json()) as any;

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.totalUsers).toBe(3);
    expect(json.inAppCreated).toBe(2);
    expect(json.sent).toBe(2);
    expect(json.data).toMatchObject({
      dryRun: false,
      targetUsers: 3,
      processedUsers: 2,
      inAppCreated: 2,
      pushAttempts: 2,
      pushTicketsSent: 2,
      failedUsers: 1,
    });
    expect(json.data.sampleErrors[0]).toContain('u-2');

    expect(dispatchSpy).toHaveBeenCalledTimes(3);
    expect(dispatchSpy.mock.calls[0][0]).toMatchObject({
      userId: 'u-1',
      title: 'Feel It Challenge Live!',
      imageUrl: 'https://cdn.sabisweat.com/banners/feel-it.jpg',
      idempotencyKey: 'feel-it-launch-2026:u-1',
      channel: 'all',
    });
  });

  it('supports async background queuing on POST /notifications/broadcast (202 Accepted)', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            order: () => ({
              range: async () => ({
                data: [{ id: 'u-1' }, { id: 'u-2' }],
                error: null,
              }),
            }),
          }),
        } as any;
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const dispatchSpy = jest
      .spyOn(notificationDispatcher, 'dispatchNotification')
      .mockResolvedValue({
        inAppCreated: true,
        unreadCount: 1,
        pushAttempts: 1,
        pushTicketsCount: 1,
        emailSent: false,
        errors: [],
      });

    const res = await fetch(`${baseUrl}/notifications/broadcast`, {
      method: 'POST',
      headers: {
        Authorization: makeToken(true),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Weekend Walk',
        body: 'Join us tomorrow at 7 AM!',
        async: true,
      }),
    });
    const json = (await res.json()) as any;

    expect(res.status).toBe(202);
    expect(json.queued).toBe(true);
    expect(json.targetUsers).toBe(2);
    expect(typeof json.broadcastId).toBe('string');

    // Allow microtasks from background execution to flush
    await new Promise((r) => setTimeout(r, 20));
    expect(dispatchSpy).toHaveBeenCalledTimes(2);
  });
});
