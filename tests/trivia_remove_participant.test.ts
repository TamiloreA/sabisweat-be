import { supabase } from '../src/config/database';
import { isExcludedFromTriviaLeaderboard } from '../src/utils/officialAuthors';
import * as triviaService from '../src/services/triviaService';
import * as triviaController from '../src/controllers/triviaController';
import triviaRoutes from '../src/routes/triviaRoutes';
import adminTriviaRoutes from '../src/routes/adminTriviaRoutes';
import triviaPublicRoutes from '../src/routes/triviaPublicRoutes';

function makeMockRes() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function makeChain(result: any) {
  const chain: any = {
    select: jest.fn(() => chain),
    delete: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    in: jest.fn(() => chain),
    lte: jest.fn(() => chain),
    order: jest.fn(() => chain),
    limit: jest.fn(() => chain),
    maybeSingle: jest.fn().mockResolvedValue(result),
    then: (resolve: any, reject?: any) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe('Trivia Leaderboard Exclusion & Remove Participant Endpoints', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('isExcludedFromTriviaLeaderboard', () => {
    it('excludes precious@sabisweat.com and precious_sabisweat regardless of casing', () => {
      expect(isExcludedFromTriviaLeaderboard({ email: 'precious@sabisweat.com' })).toBe(true);
      expect(isExcludedFromTriviaLeaderboard({ email: '  PRECIOUS@SabiSweat.com ' })).toBe(true);
      expect(isExcludedFromTriviaLeaderboard({ username: 'precious_sabisweat' })).toBe(true);
      expect(isExcludedFromTriviaLeaderboard({ username: 'Precious_SabiSweat' })).toBe(true);
    });

    it('keeps regular community users eligible', () => {
      expect(isExcludedFromTriviaLeaderboard({ email: 'tammy@example.com', username: 'Tammy' })).toBe(false);
      expect(isExcludedFromTriviaLeaderboard(null)).toBe(false);
      expect(isExcludedFromTriviaLeaderboard(undefined)).toBe(false);
    });
  });

  describe('getTriviaLeaderboard exclusion', () => {
    const closedRound = {
      id: 'round-1',
      status: 'published',
      points_per_question: 20,
      starts_at: '2026-12-03T08:48:00.000Z',
      closes_at: '2026-12-05T15:00:00.000Z',
      week_label: 'Week 1 · Thur 3 Dec',
      week_number: 1,
    };

    const submissions = [
      { round_id: 'round-1', user_id: 'u-osato', score: 5, points_earned: 100, submitted_at: '2026-12-03T09:00:00Z' },
      { round_id: 'round-1', user_id: 'u-precious', score: 4, points_earned: 80, submitted_at: '2026-12-03T09:05:00Z' },
      { round_id: 'round-1', user_id: 'u-tammy', score: 3, points_earned: 60, submitted_at: '2026-12-03T09:10:00Z' },
      { round_id: 'round-1', user_id: 'u-kheme', score: 3, points_earned: 60, submitted_at: '2026-12-03T09:12:00Z' },
    ];

    const profiles = [
      { id: 'u-osato', email: 'osato@example.com', username: 'Osato', first_name: 'Osato', last_name: null },
      { id: 'u-precious', email: 'precious@sabisweat.com', username: 'precious_sabisweat', first_name: 'Precious', last_name: null },
      { id: 'u-tammy', email: 'tammy@example.com', username: 'Tammy', first_name: 'Tammy', last_name: null },
      { id: 'u-kheme', email: 'kheme@example.com', username: 'kheme', first_name: 'Kheme', last_name: null },
    ];

    it('excludes precious_sabisweat from month/all_time standings and recalculates ranks & participantCount', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'trivia_rounds') return makeChain({ data: [closedRound], error: null });
        if (table === 'trivia_submissions') return makeChain({ data: submissions, error: null });
        if (table === 'trivia_questions') {
          return makeChain({
            data: Array.from({ length: 5 }, () => ({ round_id: 'round-1' })),
            error: null,
          });
        }
        if (table === 'profiles') return makeChain({ data: profiles, error: null });
        throw new Error(`Unexpected table: ${table}`);
      });

      const res = await triviaService.getTriviaLeaderboard(
        'month',
        undefined,
        undefined,
        '2026-12',
        new Date('2026-12-10T10:00:00.000Z')
      );

      expect(res.participantCount).toBe(3);
      expect(res.standings.map((s) => s.username)).toEqual(['Osato', 'Tammy', 'kheme']);
      expect(res.standings.map((s) => s.rank)).toEqual([1, 2, 2]);
      expect(res.standings.every((s) => !('email' in s))).toBe(true);
    });

    it('excludes precious_sabisweat from weekly standings and recalculates ranks & participantCount', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'trivia_rounds') return makeChain({ data: [closedRound], error: null });
        if (table === 'trivia_submissions') return makeChain({ data: submissions, error: null });
        if (table === 'trivia_questions') return makeChain({ count: 5, error: null });
        if (table === 'profiles') return makeChain({ data: profiles, error: null });
        throw new Error(`Unexpected table: ${table}`);
      });

      const res = await triviaService.getTriviaLeaderboard(
        'week',
        undefined,
        undefined,
        undefined,
        new Date('2026-12-10T10:00:00.000Z')
      );

      expect(res.isLocked).toBe(false);
      expect(res.participantCount).toBe(3);
      expect(res.standings.map((s) => s.username)).toEqual(['Osato', 'Tammy', 'kheme']);
      expect(res.standings.map((s) => s.rank)).toEqual([1, 2, 2]);
    });
  });

  describe('Remove participant endpoints', () => {
    it('deletes a participant submission for a specific round', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'trivia_rounds') return makeChain({ data: { id: 'round-1' }, error: null });
        if (table === 'trivia_submissions') return makeChain({ data: [{ id: 'sub-1' }], error: null });
        throw new Error(`Unexpected table: ${table}`);
      });

      const req: any = { params: { id: 'round-1', userId: 'u-precious' } };
      const res = makeMockRes();
      const next = jest.fn();

      await triviaController.removeAdminRoundParticipant(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: {
          roundId: 'round-1',
          userId: 'u-precious',
          deleted: true,
          deletedCount: 1,
        },
      });
    });

    it('returns 404 when round does not exist for round participant removal', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'trivia_rounds') return makeChain({ data: null, error: null });
        throw new Error(`Unexpected table: ${table}`);
      });

      const req: any = { params: { id: 'missing-round', userId: 'u-precious' } };
      const res = makeMockRes();
      const next = jest.fn();

      await triviaController.removeAdminRoundParticipant(req, res, next);

      expect(res.statusCode).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Trivia round not found' });
    });

    it('deletes a participant submissions across all rounds', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'trivia_submissions') {
          return makeChain({
            data: [
              { id: 'sub-1', round_id: 'round-1' },
              { id: 'sub-2', round_id: 'round-2' },
            ],
            error: null,
          });
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      const req: any = { params: { userId: 'u-precious' } };
      const res = makeMockRes();
      const next = jest.fn();

      await triviaController.removeAdminParticipant(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: {
          userId: 'u-precious',
          deleted: true,
          deletedCount: 2,
          removedRoundIds: ['round-1', 'round-2'],
        },
      });
    });

    it('wires DELETE participant routes on triviaRoutes, adminTriviaRoutes, and triviaPublicRoutes', () => {
      const extractRoutes = (router: any) =>
        (router.stack as any[])
          .filter((l) => l.route)
          .map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);

      expect(extractRoutes(triviaRoutes)).toEqual(
        expect.arrayContaining([
          'DELETE /admin/rounds/:id/participants/:userId',
          'DELETE /admin/participants/:userId',
        ])
      );
      expect(extractRoutes(adminTriviaRoutes)).toEqual(
        expect.arrayContaining([
          'DELETE /rounds/:id/participants/:userId',
          'DELETE /participants/:userId',
        ])
      );
      expect(extractRoutes(triviaPublicRoutes)).toEqual(
        expect.arrayContaining([
          'DELETE /rounds/:id/participants/:userId',
          'DELETE /participants/:userId',
        ])
      );
    });
  });
});
