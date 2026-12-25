import * as challengeService from '../src/services/challengeService';
import { supabase } from '../src/config/database';

describe('Pre-start challenge leaderboard guard (3.1)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns an empty leaderboard and null currentUser when the challenge has not started yet', async () => {
    const futureStart = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const futureEnd = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: {
                  start_at: futureStart,
                  end_at: futureEnd,
                  goal_type: 'steps_goal',
                  goal_value: 50000,
                  title: 'Upcoming 50K Challenge',
                  subtitle: 'Starts soon',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      throw new Error(`Unexpected query to table ${table} for pre-start challenge`);
    });

    const result = await challengeService.getLeaderboard('ch-upcoming', 1, 10, 'user-1');

    expect(result).toEqual({
      page: 1,
      size: 10,
      total: 0,
      goalType: 'steps_goal',
      currentUser: null,
      data: [],
    });
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(fromSpy).toHaveBeenCalledWith('challenges');
  });

  it('always returns currentUser rank when outside top 5 even with 0 steps (3.3)', async () => {
    const pastStart = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const futureEnd = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const todayStr = new Date().toISOString().split('T')[0];

    const participants = [
      { user_id: 'u1', joined_at: pastStart },
      { user_id: 'u2', joined_at: pastStart },
      { user_id: 'u3', joined_at: pastStart },
      { user_id: 'u4', joined_at: pastStart },
      { user_id: 'u5', joined_at: pastStart },
      { user_id: 'u-me', joined_at: pastStart },
    ];

    const dailySteps = [
      { user_id: 'u1', steps: 12000, date: todayStr },
      { user_id: 'u2', steps: 10000, date: todayStr },
      { user_id: 'u3', steps: 8000, date: todayStr },
      { user_id: 'u4', steps: 6000, date: todayStr },
      { user_id: 'u5', steps: 4000, date: todayStr },
    ];

    const profiles = [
      { id: 'u1', username: 'kemi_runs', first_name: 'Kemi', last_name: 'A' },
      { id: 'u2', username: 'tobi_walks', first_name: 'Tobi', last_name: 'B' },
      { id: 'u3', username: 'deborah_fit', first_name: 'Deborah', last_name: 'C' },
      { id: 'u4', username: 'moses_steps', first_name: 'Moses', last_name: 'D' },
      { id: 'u5', username: 'ayo_daily', first_name: 'Ayo', last_name: 'E' },
      { id: 'u-me', username: 'tammy', first_name: 'Tammy', last_name: 'O' },
    ];

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: {
                  start_at: pastStart,
                  end_at: futureEnd,
                  goal_type: 'steps_goal',
                  goal_value: 50000,
                  title: 'Live 50K Sprint',
                  subtitle: 'Active now',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'challenge_participants') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              is: jest.fn().mockResolvedValue({ data: participants, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'daily_steps') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockReturnValue({
              gte: jest.fn().mockReturnValue({
                lte: jest.fn().mockResolvedValue({ data: dailySteps, error: null }),
              }),
            }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({ data: profiles, error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const result = await challengeService.getLeaderboard('ch-live', 0, 5, 'u-me');

    expect(result.total).toBe(6);
    expect(result.data).toHaveLength(5);
    expect(result.data.some((entry) => entry.user.id === 'u-me')).toBe(false);
    expect(result.currentUser).toMatchObject({
      rank: 6,
      steps: 0,
      user: {
        id: 'u-me',
        username: 'tammy',
      },
    });
  });

  it('caps steps at goal_value, displays "Qualified", and ranks earliest qualifiers first on steps_goal challenges', async () => {
    const participants = [
      { user_id: 'u-first-qual', joined_at: '2026-12-23T08:00:00.000Z' },
      { user_id: 'u-more-steps-later', joined_at: '2026-12-23T08:00:00.000Z' },
      { user_id: 'u-in-progress', joined_at: '2026-12-23T08:00:00.000Z' },
    ];

    const dailySteps = [
      // Qualified on Dec 24 (105k), then walked extra 30k on Dec 25 -> 135k raw
      { user_id: 'u-first-qual', date: '2026-12-24', steps: 105000 },
      { user_id: 'u-first-qual', date: '2026-12-25', steps: 30000 },
      // Qualified on Dec 25 with 180k raw
      { user_id: 'u-more-steps-later', date: '2026-12-24', steps: 50000 },
      { user_id: 'u-more-steps-later', date: '2026-12-25', steps: 130000 },
      // Still below 100k
      { user_id: 'u-in-progress', date: '2026-12-25', steps: 85000 },
    ];

    const profiles = [
      { id: 'u-first-qual', username: 'early_finisher', first_name: 'Early', last_name: 'Finisher' },
      { id: 'u-more-steps-later', username: 'mega_walker', first_name: 'Mega', last_name: 'Walker' },
      { id: 'u-in-progress', username: 'almost_there', first_name: 'Almost', last_name: 'There' },
    ];

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: {
                  start_at: '2026-12-23T00:00:00.000Z',
                  end_at: '2027-01-03T23:59:00.000Z',
                  goal_type: 'steps',
                  goal_value: 100000,
                  title: 'Feel It Step Challenge',
                  subtitle: 'Reach 100,000 steps',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'challenge_participants') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              is: jest.fn().mockResolvedValue({ data: participants, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'daily_steps') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockReturnValue({
              gte: jest.fn().mockReturnValue({
                lte: jest.fn().mockResolvedValue({ data: dailySteps, error: null }),
              }),
            }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({ data: profiles, error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const result = await challengeService.getLeaderboard('ch-feel-it', 0, 10, 'u-more-steps-later');

    expect(result.goalType).toBe('steps_goal');
    expect(result.data).toHaveLength(3);

    // #1: qualified earliest (Dec 24), steps capped at 100,000, score "Qualified"
    expect(result.data[0]).toMatchObject({
      rank: 1,
      steps: 100000,
      score: 'Qualified',
      qualified: true,
      user: { id: 'u-first-qual' },
    });

    // #2: qualified Dec 25, capped at 100,000 (not 180,000), score "Qualified"
    expect(result.data[1]).toMatchObject({
      rank: 2,
      steps: 100000,
      score: 'Qualified',
      qualified: true,
      user: { id: 'u-more-steps-later' },
    });

    // #3: still counting steps below goal
    expect(result.data[2]).toMatchObject({
      rank: 3,
      steps: 85000,
      score: '85000',
      qualified: false,
      user: { id: 'u-in-progress' },
    });

    expect(result.currentUser).toMatchObject({
      rank: 2,
      steps: 100000,
      score: 'Qualified',
      qualified: true,
    });
  });

  it('does not cap steps on most_steps race challenges', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: {
                  start_at: '2026-12-01T00:00:00.000Z',
                  end_at: '2027-01-01T00:00:00.000Z',
                  goal_type: 'most_steps',
                  goal_value: 0,
                  title: 'December Race',
                  subtitle: 'Most steps wins',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'challenge_participants') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              is: jest.fn().mockResolvedValue({
                data: [{ user_id: 'u-racer', joined_at: '2026-12-01T08:00:00.000Z' }],
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'daily_steps') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockReturnValue({
              gte: jest.fn().mockReturnValue({
                lte: jest.fn().mockResolvedValue({
                  data: [{ user_id: 'u-racer', date: '2026-12-10', steps: 145000 }],
                  error: null,
                }),
              }),
            }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [{ id: 'u-racer', username: 'speedy' }],
              error: null,
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const result = await challengeService.getLeaderboard('ch-race', 0, 10, 'u-racer');
    expect(result.data[0]).toMatchObject({
      rank: 1,
      steps: 145000,
      score: '145000',
    });
    expect(result.data[0].qualified).toBeUndefined();
  });
});
