import { Request, Response } from 'express';
import { supabase } from '../src/config/database';
import * as adminAnalyticsController from '../src/controllers/adminAnalyticsController';
import { clearAdminAnalyticsCache } from '../src/services/adminAnalyticsService';

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res = {
    status: jest.fn((code: number) => {
      statusCode = code;
      return res;
    }),
    json: jest.fn((payload: any) => {
      body = payload;
      return res;
    }),
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('Admin Analytics Dashboard endpoints', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    clearAdminAnalyticsCache();
  });

  function mockSupabaseAnalyticsData() {
    const now = Date.now();
    const daysAgoIso = (days: number) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
    const daysAgoDate = (days: number) => daysAgoIso(days).slice(0, 10);

    const profiles = [
      {
        id: 'u-1',
        username: 'tammy',
        first_name: 'Tammy',
        last_name: 'Akin',
        email: 'tammy@sabisweat.com',
        city: 'Lagos',
        region: null,
        sabi_level: 'Champion',
        step_goal: 8000,
        streak_count: 5,
        points_balance: 1200,
        created_at: daysAgoIso(5), // new user (last 30d)
      },
      {
        id: 'u-2',
        username: 'ada',
        first_name: 'Ada',
        last_name: 'Okafor',
        email: 'ada@sabisweat.com',
        city: null,
        region: 'London',
        sabi_level: 'Mover',
        step_goal: 5000,
        streak_count: 0,
        points_balance: 800,
        created_at: daysAgoIso(45), // last month (31-60d)
      },
      {
        id: 'u-3',
        username: null,
        first_name: 'Chidi',
        last_name: null,
        email: null,
        city: null,
        region: null,
        sabi_level: null,
        step_goal: 8000,
        streak_count: 0,
        points_balance: 500,
        created_at: daysAgoIso(90), // older
      },
    ];

    const dailySteps = [
      // u-1 pre-signup backfill (must be excluded)
      { user_id: 'u-1', date: daysAgoDate(10), steps: 99999 },
      // u-1 valid steps
      { user_id: 'u-1', date: daysAgoDate(1), steps: 10000 },
      { user_id: 'u-1', date: daysAgoDate(0), steps: 9000 },
      // u-2 valid steps (older than 30d + recent)
      { user_id: 'u-2', date: daysAgoDate(40), steps: 20000 },
      { user_id: 'u-2', date: daysAgoDate(1), steps: 6000 },
      { user_id: 'u-2', date: daysAgoDate(0), steps: 7000 },
    ];

    const pointsTx = [{ amount: 300 }, { amount: 200 }];

    return jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            order: jest.fn().mockReturnValue({
              range: jest.fn().mockResolvedValue({ data: profiles, error: null }),
            }),
          }),
        } as any;
      }

      if (table === 'daily_steps') {
        return {
          select: jest.fn((_cols: string, opts?: { count?: string; head?: boolean }) => {
            if (opts?.head) {
              return Promise.resolve({ count: dailySteps.length, error: null });
            }
            return {
              range: jest.fn().mockResolvedValue({ data: dailySteps, error: null }),
            };
          }),
        } as any;
      }

      if (table === 'points_transactions') {
        return {
          select: jest.fn().mockReturnValue({
            gte: jest.fn().mockReturnValue({
              range: jest.fn().mockResolvedValue({ data: pointsTx, error: null }),
            }),
          }),
        } as any;
      }

      return {} as any;
    });
  }

  it('GET /admin/debug/analytics/overview computes stat cards, deltas, regions, and safe user rows', async () => {
    mockSupabaseAnalyticsData();

    const req = { query: {} } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminAnalyticsController.getAnalyticsOverview(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(getStatus()).toBe(200);

    const body = getBody();
    expect(body.totalUsers).toBe(3);
    expect(body.newUsers).toBe(1);
    // 10000 + 9000 + 20000 + 6000 + 7000 = 52000 (99999 pre-signup excluded)
    expect(body.totalSteps).toBe(52000);
    expect(body.averageStepsPerUser).toBe(Math.round(52000 / 3));
    // 1200 + 800 + 500 = 2500
    expect(body.totalPoints).toBe(2500);

    expect(body.comparativeMetrics).toEqual({
      totalUsersDelta: 50,
      newUsersDelta: 0,
      averageStepsPerUserDelta: expect.any(Number),
      totalStepsDelta: 160,
      totalPointsDelta: 25,
    });

    expect(body.usersByRegion).toHaveLength(3);
    expect(body.usersByRegion).toEqual(
      expect.arrayContaining([
        { region: 'lagos', usersCount: 1 },
        { region: 'london', usersCount: 1 },
        { region: 'other', usersCount: 1 },
      ])
    );

    expect(body.table.total).toBe(3);
    expect(body.table.data).toHaveLength(3);

    const u1 = body.table.data.find((u: any) => u.userId === 'u-1');
    expect(u1).toMatchObject({
      username: 'tammy',
      userName: 'Tammy Akin',
      email: 'tammy@sabisweat.com',
      sabiLevel: 'Champion',
      region: 'Lagos',
      steps: 19000,
      streak: 5,
      isNew: true,
    });
    expect(typeof u1.createdAt).toBe('string');

    const u2 = body.table.data.find((u: any) => u.userId === 'u-2');
    expect(u2).toMatchObject({
      region: 'London',
      steps: 33000,
      streak: 2,
      isNew: false,
    });

    const u3 = body.table.data.find((u: any) => u.userId === 'u-3');
    expect(u3).toMatchObject({
      email: '',
      sabiLevel: 'Starter',
      region: 'Other',
      steps: 0,
      streak: 0,
      isNew: false,
    });
  });

  it('GET /admin/debug/analytics/overview supports filter=new / isNew=true', async () => {
    mockSupabaseAnalyticsData();

    const req = { query: { filter: 'new' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminAnalyticsController.getAnalyticsOverview(req, res, next);

    expect(getStatus()).toBe(200);
    const body = getBody();
    expect(body.table.total).toBe(1);
    expect(body.table.data).toHaveLength(1);
    expect(body.table.data[0].userId).toBe('u-1');
    expect(body.table.data[0].isNew).toBe(true);
  });

  it('GET /admin/debug/analytics/overview supports region filter and pagination', async () => {
    mockSupabaseAnalyticsData();

    const req = { query: { region: 'lagos', page: '1', size: '10' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminAnalyticsController.getAnalyticsOverview(req, res, next);

    expect(getStatus()).toBe(200);
    const body = getBody();
    expect(body.totalUsers).toBe(3);
    expect(body.table.total).toBe(1);
    expect(body.table.page).toBe(1);
    expect(body.table.size).toBe(10);
    expect(body.table.data[0].userId).toBe('u-1');
  });

  it('GET /admin/debug/analytics/community-activity aggregates regional steps and daily series', async () => {
    mockSupabaseAnalyticsData();

    const req = {} as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminAnalyticsController.getCommunityActivity(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(getStatus()).toBe(200);

    const body = getBody();
    expect(body.cities).toHaveLength(3);
    expect(body.cities[0].region).toBe('london');
    expect(body.cities[0].usersCount).toBe(1);
    expect(body.cities[0].totalSteps).toBe(33000);
    expect(body.cities[0].communityActivity).toHaveLength(3);

    expect(body.cities[1].region).toBe('lagos');
    expect(body.cities[1].totalSteps).toBe(19000);
    expect(body.cities[1].communityActivity).toHaveLength(2);
  });
});
