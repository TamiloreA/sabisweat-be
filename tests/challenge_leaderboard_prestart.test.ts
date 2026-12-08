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
});
