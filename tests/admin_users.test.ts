import { Request, Response } from 'express';
import { supabase } from '../src/config/database';
import * as adminUserController from '../src/controllers/adminUserController';
import * as pointsService from '../src/services/pointsService';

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

describe('Admin User Details & Adjustments endpoints', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('GET /admin/debug/users/:userId returns full user details with metrics, challenges, redemptions, heatmap, and timeline', async () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);

    jest.spyOn(supabase.auth.admin, 'getUserById').mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
          email: 'tammy@sabisweat.com',
          created_at: '2026-05-01T10:00:00.000Z',
          last_sign_in_at: '2026-12-02T18:00:00.000Z',
        },
      },
      error: null,
    } as any);

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: 'user-1',
                  username: 'tammy',
                  first_name: 'Tammy',
                  last_name: 'Akin',
                  email: 'tammy@sabisweat.com',
                  date_of_birth: '1998-04-12',
                  gender: 'female',
                  referral_code: 'SABI123',
                  city: 'Lagos',
                  region: 'Lagos',
                  country: 'Nigeria',
                  main_goal: 'Stay active',
                  walking_frequency: 'daily',
                  step_goal: 8000,
                  stride_length_m: 0.75,
                  leaderboard_visible: true,
                  sharing_default: true,
                  onboarding_status: 'completed',
                  created_at: '2026-05-01T10:00:00.000Z',
                  updated_at: '2026-12-02T18:00:00.000Z',
                  sabi_level: 'Mover',
                  points_balance: 2450,
                  streak_count: 2,
                  longest_streak_days: 7,
                  photo_url: 'https://cdn.test/avatar.png',
                },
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
              order: jest.fn().mockReturnValue({
                range: jest.fn().mockReturnValue({
                  gte: jest.fn().mockResolvedValue({
                    data: [
                      { date: yesterday, steps: 10000, distance_km: 7.5 },
                      { date: today, steps: 9000, distance_km: 0 },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        } as any;
      }

      if (table === 'challenge_participants') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              order: jest.fn().mockResolvedValue({
                data: [
                  {
                    challenge_id: 'ch-1',
                    joined_at: `${yesterday}T08:00:00.000Z`,
                    left_at: null,
                    claimed_at: `${today}T12:00:00.000Z`,
                  },
                ],
                error: null,
              }),
            }),
          }),
        } as any;
      }

      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [
                {
                  id: 'ch-1',
                  title: 'Fresh Start 31',
                  start_at: `${yesterday}T00:00:00.000Z`,
                  end_at: `${today}T23:59:59.000Z`,
                  goal_type: 'daily_step',
                  goal_value: 8000,
                },
              ],
              error: null,
            }),
          }),
        } as any;
      }

      if (table === 'points_transactions') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                in: jest.fn().mockResolvedValue({
                  data: [{ amount: 500, reference_id: 'challenge_ch-1' }],
                  error: null,
                }),
              }),
            }),
          }),
        } as any;
      }

      if (table === 'reward_redemptions') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              order: jest.fn().mockResolvedValue({
                data: [
                  {
                    id: 'red-1',
                    reward_id: 'rew-1',
                    partner_id: 'part-1',
                    points_spent: 300,
                    status: 'completed',
                    created_at: `${today}T09:00:00.000Z`,
                    completed_at: `${today}T09:05:00.000Z`,
                  },
                ],
                error: null,
              }),
            }),
          }),
        } as any;
      }

      if (table === 'rewards') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [{ id: 'rew-1', title: 'Free Smoothie' }],
              error: null,
            }),
          }),
        } as any;
      }

      if (table === 'partners') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [{ id: 'part-1', name: 'Green Bar' }],
              error: null,
            }),
          }),
        } as any;
      }

      return {} as any;
    });

    const req = { params: { userId: 'user-1' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminUserController.getAdminUserById(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(getStatus()).toBe(200);

    const body = getBody();
    expect(body.userId).toBe('user-1');
    expect(body.auth).toEqual({
      email: 'tammy@sabisweat.com',
      createdAt: '2026-05-01T10:00:00.000Z',
      lastSignInAt: '2026-12-02T18:00:00.000Z',
    });
    expect(body.profile).toMatchObject({
      user_id: 'user-1',
      dob: '1998-04-12',
      starting_goal: 8000,
      points_balance: 2450,
      sabi_level: 'Mover',
      city: 'Lagos',
    });
    expect(body.metrics).toMatchObject({
      totalSteps: 19000,
      averageStepsPerDay: 9500,
      activeDays: 2,
      pointsBalance: 2450,
      startingGoal: 8000,
      currentStreakDays: 2,
      longestStreakDays: 7,
    });
    expect(body.challengePerformance).toEqual([
      {
        challengeId: 'ch-1',
        challenge: 'Fresh Start 31',
        steps: 19000,
        coins: 500,
        status: 'completed',
      },
    ]);
    expect(body.redemptionHistory).toEqual([
      expect.objectContaining({
        redemptionId: 'red-1',
        reward: 'Free Smoothie',
        partner: 'Green Bar',
        points: 300,
        coins: 300,
        status: 'completed',
      }),
    ]);
    expect(body.stepHeatmap).toHaveLength(2);
    expect(body.activityTimeline.length).toBeGreaterThanOrEqual(3);
  });

  it('GET /admin/debug/users/:userId returns 404 when user does not exist', async () => {
    jest.spyOn(supabase, 'from').mockImplementation(() => {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      } as any;
    });

    const req = { params: { userId: 'missing-user' } } as unknown as Request;
    const { res, getStatus } = createMockRes();
    await adminUserController.getAdminUserById(req, res, jest.fn());

    expect(getStatus()).toBe(404);
  });

  it('POST /admin/debug/users/:userId/adjust updates daily_steps and records coin adjustment via pointsService', async () => {
    const upsertMock = jest.fn().mockResolvedValue({ error: null });
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: { id: 'user-1', points_balance: 1000, step_goal: 8000 },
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
                  data: { steps: 3000, step_goal: 8000 },
                  error: null,
                }),
              }),
            }),
          }),
          upsert: upsertMock,
        } as any;
      }
      return {} as any;
    });

    const txSpy = jest.spyOn(pointsService, 'recordPointsTransaction').mockResolvedValue({
      ok: true,
      balance: 1250,
    } as any);

    const req = {
      params: { userId: 'user-1' },
      user: { id: 'admin-1' },
      body: {
        day: '2026-12-03',
        stepsAction: 'add',
        steps: 1500,
        coinsAction: 'add',
        coins: 250,
        reason: 'Manual support credit',
      },
    } as unknown as Request;

    const { res, getStatus, getBody } = createMockRes();
    await adminUserController.adjustUserMetrics(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        date: '2026-12-03',
        steps: 4500,
      }),
      { onConflict: 'user_id,date' }
    );
    expect(txSpy).toHaveBeenCalledWith(
      'user-1',
      250,
      'admin_adjustment',
      'Manual support credit',
      expect.stringContaining('admin_adjust_user-1_'),
      expect.objectContaining({ adjustedByAdminId: 'admin-1', coinsAction: 'add' })
    );
    expect(getBody()).toEqual({
      ok: true,
      userId: 'user-1',
      day: '2026-12-03',
      adjustments: {
        stepsChanged: 1500,
        coinsChanged: 250,
      },
      metrics: {
        stepsForDay: 4500,
        pointsBalance: 1250,
      },
    });
  });

  it('POST /admin/debug/users/:userId/adjust rejects empty adjustments with 400', async () => {
    const req = {
      params: { userId: 'user-1' },
      body: {},
    } as unknown as Request;

    const { res, getStatus } = createMockRes();
    await adminUserController.adjustUserMetrics(req, res, jest.fn());

    expect(getStatus()).toBe(400);
  });
});
