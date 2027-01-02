import crypto from 'crypto';
import { optionalAuth } from '../src/middleware/auth';
import * as publicPollsController from '../src/controllers/publicPollsController';
import * as newsService from '../src/services/newsService';
import triviaRoutes from '../src/routes/triviaRoutes';
import triviaPublicRoutes from '../src/routes/triviaPublicRoutes';
import publicPollsRoutes from '../src/routes/publicPollsRoutes';
import { supabase } from '../src/config/database';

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

const TEST_JWT_SECRET = 'test-public-content-studio-jwt-secret';

function makeJwt(payload: Record<string, any>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TEST_JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

describe('Public Content Studio Endpoints (Trivia & Official Polls)', () => {
  const originalJwtSecret = process.env.SUPABASE_JWT_SECRET;

  beforeAll(() => {
    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
  });

  afterAll(() => {
    if (originalJwtSecret === undefined) {
      delete process.env.SUPABASE_JWT_SECRET;
    } else {
      process.env.SUPABASE_JWT_SECRET = originalJwtSecret;
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('optionalAuth middleware', () => {
    it('allows requests without an Authorization header', async () => {
      const req: any = { headers: {} };
      const res = makeMockRes();
      const next = jest.fn();

      await optionalAuth(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.user).toBeUndefined();
    });

    it('populates req.user when a valid Bearer JWT is provided', async () => {
      const token = makeJwt({ sub: 'user-123', exp: Math.floor(Date.now() / 1000) + 3600 });
      const req: any = { headers: { authorization: `Bearer ${token}` } };
      const res = makeMockRes();
      const next = jest.fn();

      await optionalAuth(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(req.user?.id).toBe('user-123');
    });
  });

  describe('Route wiring', () => {
    it('registers /leaderboard before requireAuth on triviaRoutes', () => {
      const stack = (triviaRoutes as any).stack as any[];
      const lbIdx = stack.findIndex((l) => l.route?.path === '/leaderboard');
      const authIdx = stack.findIndex((l) => l.name === 'requireAuth');
      expect(lbIdx).toBeGreaterThanOrEqual(0);
      expect(authIdx).toBeGreaterThan(lbIdx);
    });

    it('exposes all public trivia endpoints without requireAuth', () => {
      const stack = (triviaPublicRoutes as any).stack as any[];
      const paths = stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
      expect(paths).toEqual(
        expect.arrayContaining([
          'GET /rounds',
          'POST /rounds',
          'PATCH /rounds/:id',
          'DELETE /rounds/:id',
          'GET /questions',
          'GET /leaderboard',
        ])
      );
      expect(stack.some((l) => l.name === 'requireAuth')).toBe(false);
    });

    it('exposes all public official polls endpoints without requireAuth', () => {
      const stack = (publicPollsRoutes as any).stack as any[];
      const paths = stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
      expect(paths).toEqual(
        expect.arrayContaining([
          'GET /',
          'POST /',
          'PATCH /:id/close',
          'DELETE /:id',
        ])
      );
      expect(stack.some((l) => l.name === 'requireAuth')).toBe(false);
    });
  });

  describe('Public Official Community Polls (/polls/public*)', () => {
    it('validates title and 2-6 pollOptions on POST /polls/public', async () => {
      const res1 = makeMockRes();
      await publicPollsController.createPublicPoll(
        { body: { title: '   ', pollOptions: ['A', 'B'] } } as any,
        res1,
        jest.fn()
      );
      expect(res1.statusCode).toBe(400);

      const res2 = makeMockRes();
      await publicPollsController.createPublicPoll(
        { body: { title: 'Best walk time?', pollOptions: ['Only one'] } } as any,
        res2,
        jest.fn()
      );
      expect(res2.statusCode).toBe(400);

      const res3 = makeMockRes();
      await publicPollsController.createPublicPoll(
        { body: { title: 'Too many?', pollOptions: ['1', '2', '3', '4', '5', '6', '7'] } } as any,
        res3,
        jest.fn()
      );
      expect(res3.statusCode).toBe(400);
    });

    it('lists official polls with computed percentages and filters by status and search', async () => {
      const pollRows = [
        {
          id: 'poll-1',
          title: 'What time do you prefer your weekend group walk?',
          description: 'Poll',
          kind: 'poll',
          tag: 'poll',
          status: 'active',
          poll_ends_at: null,
          created_at: '2026-12-08T12:00:00.000Z',
        },
        {
          id: 'poll-2',
          title: 'Favorite recovery snack?',
          description: 'Poll',
          kind: 'poll',
          tag: 'poll_closed',
          status: 'closed',
          poll_ends_at: '2026-12-01T12:00:00.000Z',
          created_at: '2026-12-01T10:00:00.000Z',
        },
      ];
      const optionRows = [
        { id: 'opt-1', news_id: 'poll-1', text: '6:00 AM', sort_order: 0 },
        { id: 'opt-2', news_id: 'poll-1', text: '7:30 AM', sort_order: 1 },
        { id: 'opt-3', news_id: 'poll-2', text: 'Banana', sort_order: 0 },
        { id: 'opt-4', news_id: 'poll-2', text: 'Yogurt', sort_order: 1 },
      ];
      const voteRows = [
        { option_id: 'opt-1' },
        { option_id: 'opt-2' },
        { option_id: 'opt-2' },
        { option_id: 'opt-3' },
      ];

      jest.spyOn(supabase, 'from').mockImplementation((table: string): any => {
        if (table === 'news') {
          return {
            select: () => ({
              eq: () => ({
                order: () => Promise.resolve({ data: pollRows, error: null }),
              }),
            }),
          };
        }
        if (table === 'news_poll_options') {
          return {
            select: () => ({
              in: () => ({
                order: () => Promise.resolve({ data: optionRows, error: null }),
              }),
            }),
          };
        }
        if (table === 'news_poll_votes') {
          return {
            select: () => ({
              in: () => Promise.resolve({ data: voteRows, error: null }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      });

      const resAll = makeMockRes();
      await publicPollsController.listPublicPolls({ query: {} } as any, resAll, jest.fn());
      expect(resAll.statusCode).toBe(200);
      expect(resAll.body.total).toBe(2);
      expect(resAll.body.data[0]).toEqual({
        id: 'poll-1',
        title: 'What time do you prefer your weekend group walk?',
        description: 'Poll',
        status: 'active',
        isOfficial: true,
        totalVotes: 3,
        options: [
          { id: 'opt-1', text: '6:00 AM', votesCount: 1, percentage: 33 },
          { id: 'opt-2', text: '7:30 AM', votesCount: 2, percentage: 67 },
        ],
        createdAt: '2026-12-08T12:00:00.000Z',
        closesAt: null,
      });

      const resClosed = makeMockRes();
      await publicPollsController.listPublicPolls(
        { query: { status: 'closed', search: 'recovery' } } as any,
        resClosed,
        jest.fn()
      );
      expect(resClosed.statusCode).toBe(200);
      expect(resClosed.body.total).toBe(1);
      expect(resClosed.body.data[0].id).toBe('poll-2');
      expect(resClosed.body.data[0].status).toBe('closed');
    });

    it('closes an official poll and returns 404 when not found', async () => {
      jest.spyOn(newsService, 'closePublicOfficialPoll').mockResolvedValueOnce({
        id: 'poll-1',
        title: 'Weekend walk?',
        description: 'Poll',
        status: 'closed',
        isOfficial: true,
        totalVotes: 5,
        options: [],
        createdAt: '2026-12-08T12:00:00.000Z',
        closesAt: '2026-12-08T22:00:00.000Z',
      });

      const resOk = makeMockRes();
      await publicPollsController.closePublicPoll({ params: { id: 'poll-1' } } as any, resOk, jest.fn());
      expect(resOk.statusCode).toBe(200);
      expect(resOk.body.data.status).toBe('closed');

      jest.spyOn(newsService, 'closePublicOfficialPoll').mockResolvedValueOnce(null);
      const resNotFound = makeMockRes();
      await publicPollsController.closePublicPoll({ params: { id: 'missing' } } as any, resNotFound, jest.fn());
      expect(resNotFound.statusCode).toBe(404);
    });

    it('deletes an official poll and returns 404 when not found', async () => {
      jest.spyOn(newsService, 'deletePublicOfficialPoll').mockResolvedValueOnce(true);
      const resOk = makeMockRes();
      await publicPollsController.deletePublicPoll({ params: { id: 'poll-1' } } as any, resOk, jest.fn());
      expect(resOk.statusCode).toBe(200);
      expect(resOk.body).toEqual({ success: true });

      jest.spyOn(newsService, 'deletePublicOfficialPoll').mockResolvedValueOnce(false);
      const resNotFound = makeMockRes();
      await publicPollsController.deletePublicPoll({ params: { id: 'missing' } } as any, resNotFound, jest.fn());
      expect(resNotFound.statusCode).toBe(404);
    });
  });
});
