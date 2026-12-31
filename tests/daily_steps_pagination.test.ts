import { supabase } from '../src/config/database';
import {
  fetchDailyStepsForUsers,
  DailyStepRecord,
} from '../src/utils/dailyStepsQuery';
import * as challengeService from '../src/services/challengeService';

jest.mock('../src/config/database', () => ({
  supabase: {
    from: jest.fn(),
  },
}));

const mockedSupabase = supabase as unknown as { from: jest.Mock };

describe('fetchDailyStepsForUsers pagination & chunking', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('paginates past PostgREST 1,000-row cap and chunks >100 users without dropping any rows', async () => {
    // Build 177 users with 1,145 total rows (mirroring Feel It Step Challenge)
    const userIds = Array.from({ length: 177 }, (_, i) => `user-${String(i).padStart(3, '0')}`);
    const targetUserId = 'user-150';
    const allDataset: DailyStepRecord[] = [];

    for (const uid of userIds) {
      const days = uid === targetUserId ? 9 : 6;
      for (let d = 0; d < days; d++) {
        allDataset.push({
          user_id: uid,
          date: `2026-12-${String(23 + d).padStart(2, '0')}`,
          steps: uid === targetUserId ? (d === 2 ? 11255 : 9962) : 1000,
        });
      }
    }

    // Add extra rows for first chunk users so chunk 1 alone exceeds 1,000 rows (e.g. 1,120 rows)
    for (let u = 0; u < 60; u++) {
      const uid = userIds[u];
      for (let d = 6; d < 15; d++) {
        allDataset.push({
          user_id: uid,
          date: `2027-01-${String(d - 5).padStart(2, '0')}`,
          steps: 500,
        });
      }
    }

    // Sort deterministically by (user_id, date) as PostgREST will
    allDataset.sort((a, b) =>
      a.user_id !== b.user_id
        ? a.user_id.localeCompare(b.user_id)
        : a.date.localeCompare(b.date)
    );

    const rangeCalls: Array<{ batchSize: number; from: number; to: number }> = [];

    mockedSupabase.from.mockImplementation((table: string) => {
      if (table !== 'daily_steps') {
        throw new Error(`Unexpected table: ${table}`);
      }
      let filterUserIds: string[] = [];
      let startDate = '';
      let endDate = '';

      const builder: any = {
        select: () => builder,
        in: (_col: string, ids: string[]) => {
          filterUserIds = ids;
          return builder;
        },
        gte: (_col: string, val: string) => {
          startDate = val;
          return builder;
        },
        lte: (_col: string, val: string) => {
          endDate = val;
          return builder;
        },
        order: () => builder,
        range: async (from: number, to: number) => {
          rangeCalls.push({ batchSize: filterUserIds.length, from, to });
          const idSet = new Set(filterUserIds);
          const filtered = allDataset.filter(
            (r) => idSet.has(r.user_id) && r.date >= startDate && r.date <= endDate
          );
          // Enforce PostgREST 1,000-row hard cap per response
          const page = filtered.slice(from, Math.min(to + 1, from + 1000));
          return { data: page, error: null };
        },
      };
      return builder;
    });

    const rows = await fetchDailyStepsForUsers(userIds, '2026-12-23', '2027-01-31');

    expect(rows.length).toBe(allDataset.length);
    // Chunk 1 had 100 users (>1,000 rows -> 2 pages), Chunk 2 had 77 users (1 page)
    expect(rangeCalls).toEqual([
      { batchSize: 100, from: 0, to: 999 },
      { batchSize: 100, from: 1000, to: 1999 },
      { batchSize: 77, from: 0, to: 999 },
    ]);

    const targetSum = rows
      .filter((r) => r.user_id === targetUserId)
      .reduce((sum, r) => sum + r.steps, 0);
    expect(targetSum).toBe(11255 + 8 * 9962);
  });

  it('handles exact 1,000-row boundary cleanly without looping infinitely', async () => {
    const userIds = ['u1'];
    const dataset: DailyStepRecord[] = Array.from({ length: 1000 }, (_, idx) => ({
      user_id: 'u1',
      date: `2026-01-${String((idx % 28) + 1).padStart(2, '0')}`,
      steps: 10,
    }));

    const rangeCalls: Array<[number, number]> = [];
    mockedSupabase.from.mockImplementation(() => {
      const builder: any = {
        select: () => builder,
        in: () => builder,
        gte: () => builder,
        lte: () => builder,
        order: () => builder,
        range: async (from: number, to: number) => {
          rangeCalls.push([from, to]);
          return { data: dataset.slice(from, to + 1), error: null };
        },
      };
      return builder;
    });

    const rows = await fetchDailyStepsForUsers(userIds, '2026-01-01', '2026-12-31');
    expect(rows.length).toBe(1000);
    expect(rangeCalls).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it('remains compatible with legacy Jest mocks whose .lte() returns a plain Promise', async () => {
    mockedSupabase.from.mockImplementation(() => ({
      select: () => ({
        in: () => ({
          gte: () => ({
            lte: () =>
              Promise.resolve({
                data: [{ user_id: 'u1', steps: 4500, date: '2026-12-25' }],
                error: null,
              }),
          }),
        }),
      }),
    }));

    const rows = await fetchDailyStepsForUsers(['u1'], '2026-12-23', '2027-01-03');
    expect(rows).toEqual([{ user_id: 'u1', steps: 4500, date: '2026-12-25' }]);
  });

  it('computes exact currentUser.steps in challengeService.getLeaderboard when daily_steps exceeds 1,000 rows', async () => {
    const challengeId = '20680bf4-4b36-4bd4-84ca-50a11bec44fc';
    const targetUserId = '78320ffa-0c62-43f3-b494-4407b20fe8f3';

    const participants = [
      ...Array.from({ length: 140 }, (_, i) => ({
        user_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        joined_at: '2026-12-20T00:00:00.000Z',
      })),
      {
        user_id: targetUserId,
        joined_at: '2026-12-20T00:00:00.000Z',
      },
    ];

    const stepRows: DailyStepRecord[] = [];
    for (let i = 0; i < 140; i++) {
      const uid = participants[i].user_id;
      for (let d = 23; d <= 30; d++) {
        stepRows.push({ user_id: uid, date: `2026-12-${d}`, steps: 2000 });
      }
    }
    // 140 * 8 = 1,120 rows before targetUserId's 9 rows summing to 90,951
    const targetDaily = [
      ['2026-12-23', 15271],
      ['2026-12-24', 16949],
      ['2026-12-25', 11255],
      ['2026-12-26', 12262],
      ['2026-12-27', 5058],
      ['2026-12-28', 12243],
      ['2026-12-29', 8523],
      ['2026-12-30', 8324],
      ['2026-12-31', 1066],
    ] as const;
    for (const [date, steps] of targetDaily) {
      stepRows.push({ user_id: targetUserId, date, steps });
    }
    stepRows.sort((a, b) =>
      a.user_id !== b.user_id
        ? a.user_id.localeCompare(b.user_id)
        : a.date.localeCompare(b.date)
    );

    mockedSupabase.from.mockImplementation((table: string) => {
      if (table === 'challenges') {
        const challengeResult = async () => ({
          data: {
            id: challengeId,
            title: 'Feel It Step Challenge',
            subtitle: 'Hit 100,000 steps',
            goal_type: 'steps_goal',
            goal_value: 100000,
            start_at: '2026-12-23T00:00:00.000Z',
            end_at: '2027-01-03T23:59:59.000Z',
            country: 'Nigeria',
          },
          error: null,
        });
        return {
          select: () => ({
            eq: () => ({
              single: challengeResult,
              maybeSingle: challengeResult,
            }),
          }),
        };
      }
      if (table === 'challenge_participants') {
        return {
          select: () => ({
            eq: () => ({
              is: async () => ({ data: participants, error: null }),
            }),
          }),
        };
      }
      if (table === 'daily_steps') {
        let filterIds: string[] = [];
        const builder: any = {
          select: () => builder,
          in: (_c: string, ids: string[]) => {
            filterIds = ids;
            return builder;
          },
          gte: () => builder,
          lte: () => builder,
          order: () => builder,
          range: async (from: number, to: number) => {
            const set = new Set(filterIds);
            const filtered = stepRows.filter((r) => set.has(r.user_id));
            return {
              data: filtered.slice(from, Math.min(to + 1, from + 1000)),
              error: null,
            };
          },
        };
        return builder;
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            in: async (_c: string, ids: string[]) => ({
              data: ids.map((id) => ({
                id,
                username: id === targetUserId ? 'phebes' : `user_${id.slice(-4)}`,
                display_name: id === targetUserId ? 'Phebes' : 'Runner',
                avatar_url: null,
                photo_url: null,
              })),
              error: null,
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const result = await challengeService.getLeaderboard(challengeId, 0, 5, targetUserId);
    expect(result.currentUser).not.toBeNull();
    expect(result.currentUser?.steps).toBe(90951);
    expect(result.currentUser?.rank).toBe(1);
    expect(result.data[0].user.id).toBe(targetUserId);
    expect(result.data[0].steps).toBe(90951);
  });
});
