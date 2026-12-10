import { supabase } from '../src/config/database';
import * as challengeService from '../src/services/challengeService';
import * as challengeController from '../src/controllers/challengeController';
import challengeRoutes from '../src/routes/challengeRoutes';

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
    eq: jest.fn(() => chain),
    in: jest.fn(() => chain),
    is: jest.fn(() => chain),
    order: jest.fn(() => chain),
    maybeSingle: jest.fn().mockResolvedValue(result),
    then: (resolve: any, reject?: any) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe('GET /challenges/:id/participants', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns plain participants roster without ranks or steps even for upcoming challenges, placing currentUser first', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') return makeChain({ data: { id: 'ch-upcoming' }, error: null });
      if (table === 'challenge_participants') {
        return makeChain({
          data: [
            { user_id: 'u-osato', joined_at: '2026-12-09T10:00:00.000Z' },
            { user_id: 'u-tammy', joined_at: '2026-12-08T10:00:00.000Z' },
            { user_id: 'u-zon', joined_at: '2026-12-10T10:00:00.000Z' },
          ],
          error: null,
        });
      }
      if (table === 'profiles') {
        return makeChain({
          data: [
            { id: 'u-osato', first_name: 'Osato', last_name: null, username: 'osato', photo_url: null, photo_base64: null, avatar_id: 'av-1' },
            { id: 'u-tammy', first_name: 'Tammy', last_name: 'A', username: 'tammy', photo_url: 'https://cdn/t.jpg', photo_base64: null, avatar_id: null },
            { id: 'u-zon', first_name: null, last_name: null, username: 'zon_moves', photo_url: null, photo_base64: null, avatar_id: 'av-2' },
          ],
          error: null,
        });
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const result = await challengeService.getChallengeParticipants('ch-upcoming', 0, 50, 'u-tammy');

    expect(result.total).toBe(3);
    expect(result.data.map((p) => p.userId)).toEqual(['u-tammy', 'u-zon', 'u-osato']);
    expect(result.data[0]).toEqual({
      userId: 'u-tammy',
      displayName: 'Tammy A',
      username: 'tammy',
      photoUrl: 'https://cdn/t.jpg',
      avatarId: null,
      joinedAt: '2026-12-08T10:00:00.000Z',
      isCurrentUser: true,
    });
    expect(result.data.every((p: any) => !('rank' in p) && !('steps' in p) && !('email' in p))).toBe(true);
  });

  it('returns 404 when challenge does not exist', async () => {
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') return makeChain({ data: null, error: null });
      throw new Error(`Unexpected table ${table}`);
    });

    const req: any = { params: { id: 'missing-id' }, query: {}, user: { id: 'u-tammy' } };
    const res = makeMockRes();
    const next = jest.fn();

    await challengeController.getParticipants(req, res, next);

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ success: false, message: 'Challenge not found' });
  });

  it('wires GET /:id/participants on challengeRoutes', () => {
    const routes = ((challengeRoutes as any).stack as any[])
      .filter((l) => l.route)
      .map((l) => `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`);
    expect(routes).toContain('GET /:id/participants');
  });
});
