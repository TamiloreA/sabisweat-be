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
});
