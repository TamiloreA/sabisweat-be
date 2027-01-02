import crypto from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import app from '../src/app';
import { supabase } from '../src/config/database';
import {
  buildUuidPrefixRange,
  isFullUuid,
  isInvalidUuidDbError,
  isReservedNonUuidId,
  isShortId,
  resolveUuidFromShortId,
  toShortId,
  tryResolveStrictEntityId,
} from '../src/utils/shortIdResolver';
import * as challengeService from '../src/services/challengeService';
import * as communityService from '../src/services/communityService';

const CHALLENGE_UUID = 'e99f51d5-4a12-4c88-9b11-1234567890ab';
const CHALLENGE_SHORT = 'e99f51d5';
const CLUB_UUID = 'a1b2c3d4-1111-4222-8333-abcdef123456';
const CLUB_SHORT = 'a1b2c3d4';
const TEST_USER_ID = '99999999-9999-4999-8999-999999999999';

const TEST_JWT_SECRET = 'test-short-id-resolution-jwt-secret';

function makeBearerToken(sub = TEST_USER_ID): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      email: 'tester@sabisweat.com',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TEST_JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `Bearer ${header}.${payload}.${sig}`;
}

describe('Short UUID Prefix (shortId) Resolution', () => {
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

  describe('shortIdResolver utilities', () => {
    it('validates UUIDs, 8-char hex shortIds, range bounds, and DB 22P02 errors', () => {
      expect(isFullUuid(CHALLENGE_UUID)).toBe(true);
      expect(isFullUuid(CHALLENGE_SHORT)).toBe(false);

      expect(isShortId(CHALLENGE_SHORT)).toBe(true);
      expect(isShortId('E99F51D5')).toBe(true);
      expect(isShortId('e99f51d')).toBe(false);
      expect(isShortId('e99f51d5a')).toBe(false);
      expect(isShortId('zzzzzzzz')).toBe(false);

      expect(toShortId(CHALLENGE_UUID)).toBe(CHALLENGE_SHORT);
      expect(buildUuidPrefixRange('E99F51D5')).toEqual({
        min: 'e99f51d5-0000-0000-0000-000000000000',
        max: 'e99f51d5-ffff-ffff-ffff-ffffffffffff',
      });

      expect(isInvalidUuidDbError({ code: '22P02' })).toBe(true);
      expect(
        isInvalidUuidDbError({ message: 'invalid input syntax for type uuid: "bad-id"' })
      ).toBe(true);
      expect(isReservedNonUuidId('leaderboard')).toBe(true);
      expect(isReservedNonUuidId('')).toBe(true);
      expect(isReservedNonUuidId(CLUB_SHORT)).toBe(false);
    });

    it('throws 409 on ambiguous prefix collisions unless ambiguousAsNull is set', async () => {
      jest.spyOn(supabase, 'from').mockImplementation(() => {
        const chain: any = {
          select: () => chain,
          gte: () => chain,
          lte: () => chain,
          limit: async () => ({
            data: [
              { id: 'e99f51d5-0000-4000-8000-000000000001' },
              { id: 'e99f51d5-0000-4000-8000-000000000002' },
            ],
            error: null,
          }),
        };
        return chain;
      });

      await expect(resolveUuidFromShortId('challenges', CHALLENGE_SHORT)).rejects.toMatchObject({
        status: 409,
      });

      await expect(
        tryResolveStrictEntityId('challenges', CHALLENGE_SHORT)
      ).resolves.toBeNull();
    });
  });

  describe('Challenge routes with shortIds & full UUIDs', () => {
    it('resolves GET /challenges/:shortId (case-insensitive) via full UUID lookup', async () => {
      const challengeRow = {
        id: CHALLENGE_UUID,
        title: '10k Steps April',
        subtitle: 'Walk every day',
        description: 'Move together',
        reward_text: 'Badge',
        goal_type: 'steps_goal',
        goal_value: 10000,
        start_at: '2026-04-01T00:00:00.000Z',
        end_at: '2026-04-30T23:59:59.000Z',
        host_name: 'Lagos Runners',
        host_club_id: CLUB_UUID,
        is_official: false,
        who_can_join: 'everyone',
      };

      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        let isRangeScan = false;
        const eqFilters: Record<string, string> = {};
        const chain: any = {
          select: () => chain,
          gte: () => {
            isRangeScan = true;
            return chain;
          },
          lte: () => chain,
          eq: (col: string, val: string) => {
            eqFilters[col] = val;
            return chain;
          },
          in: () => chain,
          is: () => chain,
          order: () => chain,
          limit: async () =>
            isRangeScan
              ? { data: [{ id: CHALLENGE_UUID }], error: null }
              : { data: [], error: null },
          single: async () => {
            if (table === 'challenges' && eqFilters.id === CHALLENGE_UUID) {
              return { data: challengeRow, error: null };
            }
            return { data: null, error: { code: 'PGRST116' } };
          },
          maybeSingle: async () => {
            if (table === 'clubs') {
              return { data: { id: CLUB_UUID, name: 'Lagos Runners', profile_image_url: null, theme: 'green' }, error: null };
            }
            return { data: null, error: null };
          },
          then: (resolve: any, reject?: any) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve, reject),
        };
        return chain;
      });

      const res = await fetch(`${baseUrl}/challenges/${CHALLENGE_SHORT.toUpperCase()}`, {
        headers: { Authorization: makeBearerToken() },
      });
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.data.id).toBe(CHALLENGE_UUID);
      expect(body.data.title).toBe('10k Steps April');
    });

    it('returns clean 404 (not 500) for non-matching shortId or invalid UUID cast on challenge routes', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        let isRangeScan = false;
        let eqId = '';
        const chain: any = {
          select: () => chain,
          gte: () => {
            isRangeScan = true;
            return chain;
          },
          lte: () => chain,
          eq: (col: string, val: string) => {
            if (col === 'id') eqId = val;
            return chain;
          },
          limit: async () => ({ data: [], error: null }),
          single: async () => {
            if (!isRangeScan && table === 'challenges' && eqId === 'bad-id-value') {
              return {
                data: null,
                error: { code: '22P02', message: 'invalid input syntax for type uuid: "bad-id-value"' },
              };
            }
            return { data: null, error: { code: 'PGRST116' } };
          },
          maybeSingle: async () => {
            if (table === 'challenges' && eqId === 'bad-id-value') {
              return {
                data: null,
                error: { code: '22P02', message: 'invalid input syntax for type uuid: "bad-id-value"' },
              };
            }
            return { data: null, error: null };
          },
        };
        return chain;
      });

      const missingShortRes = await fetch(`${baseUrl}/challenges/deadbeef`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(missingShortRes.status).toBe(404);

      const invalidIdRes = await fetch(`${baseUrl}/challenges/bad-id-value`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(invalidIdRes.status).toBe(404);

      const badLeaderboardRes = await fetch(`${baseUrl}/challenges/deadbeef/leaderboard`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(badLeaderboardRes.status).toBe(404);

      await expect(challengeService.joinChallenge('deadbeef', TEST_USER_ID)).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('Club routes (/clubs and /community/clubs) with shortIds & full UUIDs', () => {
    function mockClubSupabase() {
      return jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        let isRangeScan = false;
        let gteMin = '';
        const eqFilters: Record<string, string> = {};
        const chain: any = {
          select: () => chain,
          gte: (_col: string, val: string) => {
            isRangeScan = true;
            gteMin = val;
            return chain;
          },
          lte: () => chain,
          eq: (col: string, val: string) => {
            eqFilters[col] = val;
            return chain;
          },
          in: () => chain,
          is: () => chain,
          order: () => chain,
          range: async () => {
            if (table === 'club_members' && eqFilters.club_id === CLUB_UUID) {
              return { data: [], count: 0, error: null };
            }
            if (eqFilters.club_id === 'invalid-club-slug') {
              return {
                data: null,
                error: { code: '22P02', message: 'invalid input syntax for type uuid: "invalid-club-slug"' },
              };
            }
            return { data: [], error: null };
          },
          limit: async () => {
            if (isRangeScan && table === 'clubs' && gteMin.startsWith(CLUB_SHORT)) {
              return { data: [{ id: CLUB_UUID }], error: null };
            }
            return { data: [], error: null };
          },
          single: async () => {
            if (table === 'clubs' && eqFilters.id === CLUB_UUID) {
              return {
                data: {
                  id: CLUB_UUID,
                  name: 'Lagos Runners',
                  description: 'Morning runners',
                  tag: 'lagos-runners',
                  location_scope: 'city',
                  location_text: 'Lagos',
                  country: 'Nigeria',
                  country_code: 'NG',
                  regions: ['Lagos'],
                  status: 'approved',
                  is_private: false,
                  members_count: 1,
                  created_at: '2026-10-01T00:00:00.000Z',
                },
                error: null,
              };
            }
            return {
              data: null,
              error: { code: '22P02', message: 'invalid input syntax for type uuid' },
            };
          },
          maybeSingle: async () => ({ data: null, error: null }),
          then: (resolve: any, reject?: any) =>
            Promise.resolve({ data: [], error: null, count: 1 }).then(resolve, reject),
        };
        return chain;
      });
    }

    it('resolves GET /clubs/:shortId, GET /community/clubs/:shortId, and full UUID backward compatibility', async () => {
      mockClubSupabase();

      const aliasRes = await fetch(`${baseUrl}/clubs/${CLUB_SHORT}`, {
        headers: { Authorization: makeBearerToken() },
      });
      const aliasBody = (await aliasRes.json()) as any;
      expect(aliasRes.status).toBe(200);
      expect(aliasBody.data.id).toBe(CLUB_UUID);
      expect(aliasBody.data.name).toBe('Lagos Runners');

      const communityRes = await fetch(`${baseUrl}/community/clubs/${CLUB_SHORT}`, {
        headers: { Authorization: makeBearerToken() },
      });
      const communityBody = (await communityRes.json()) as any;
      expect(communityRes.status).toBe(200);
      expect(communityBody.data.id).toBe(CLUB_UUID);

      const fullUuidRes = await fetch(`${baseUrl}/api/v1/clubs/${CLUB_UUID}`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(fullUuidRes.status).toBe(200);
    });

    it('resolves club sub-routes with shortId and returns 404 on invalid/missing shortId', async () => {
      mockClubSupabase();

      const membersRes = await fetch(`${baseUrl}/clubs/${CLUB_SHORT}/members`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(membersRes.status).toBe(200);

      const badShortRes = await fetch(`${baseUrl}/clubs/00000000`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(badShortRes.status).toBe(404);

      const badSubRouteRes = await fetch(`${baseUrl}/clubs/00000000/members`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(badSubRouteRes.status).toBe(404);

      const badUuidMembersRes = await fetch(`${baseUrl}/community/clubs/invalid-club-slug/members`, {
        headers: { Authorization: makeBearerToken() },
      });
      expect(badUuidMembersRes.status).toBe(404);

      await expect(communityService.leaveClub('00000000', TEST_USER_ID)).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('GET /api/v1/public/share-preview/:type/:id with shortIds', () => {
    it('resolves 8-char shortIds for challenges and clubs and returns 404 for unknown shortIds', async () => {
      jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
        let isRangeScan = false;
        let gteMin = '';
        let eqId = '';
        const chain: any = {
          select: () => chain,
          gte: (_col: string, val: string) => {
            isRangeScan = true;
            gteMin = val;
            return chain;
          },
          lte: () => chain,
          eq: (col: string, val: string) => {
            if (col === 'id') eqId = val;
            return chain;
          },
          limit: async () => {
            if (!isRangeScan) return { data: [], error: null };
            if (table === 'challenges' && gteMin.startsWith(CHALLENGE_SHORT)) {
              return { data: [{ id: CHALLENGE_UUID }], error: null };
            }
            if (table === 'clubs' && gteMin.startsWith(CLUB_SHORT)) {
              return { data: [{ id: CLUB_UUID }], error: null };
            }
            return { data: [], error: null };
          },
          maybeSingle: async () => {
            if (table === 'challenges' && eqId === CHALLENGE_UUID) {
              return {
                data: {
                  id: CHALLENGE_UUID,
                  title: '10k Steps April',
                  subtitle: 'Join the movement',
                  description: 'Desc',
                  hero_image_url: 'https://cdn.sabisweat.com/ch.jpg',
                  who_can_join: 'everyone',
                },
                error: null,
              };
            }
            if (table === 'clubs' && eqId === CLUB_UUID) {
              return {
                data: {
                  id: CLUB_UUID,
                  name: 'Lagos Runners',
                  description: 'Morning runners',
                  profile_image_url: 'https://cdn.sabisweat.com/club.jpg',
                  status: 'approved',
                  is_private: false,
                },
                error: null,
              };
            }
            return { data: null, error: null };
          },
        };
        return chain;
      });

      const challengePreview = await fetch(
        `${baseUrl}/api/v1/public/share-preview/challenges/${CHALLENGE_SHORT}`
      );
      expect(challengePreview.status).toBe(200);
      expect(await challengePreview.json()).toEqual({
        title: '10k Steps April',
        description: 'Join the movement',
        imageUrl: 'https://cdn.sabisweat.com/ch.jpg',
      });

      const clubPreview = await fetch(
        `${baseUrl}/api/v1/public/share-preview/clubs/${CLUB_SHORT.toUpperCase()}`
      );
      expect(clubPreview.status).toBe(200);
      expect(await clubPreview.json()).toEqual({
        title: 'Lagos Runners',
        description: 'Morning runners',
        imageUrl: 'https://cdn.sabisweat.com/club.jpg',
      });

      const missingPreview = await fetch(
        `${baseUrl}/api/v1/public/share-preview/clubs/ffffffff`
      );
      expect(missingPreview.status).toBe(404);
    });
  });
});
