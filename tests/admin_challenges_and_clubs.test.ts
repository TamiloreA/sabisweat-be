/**
 * Integration & Unit Tests for Admin Challenges and Admin Clubs Management
 */

import { Request, Response } from 'express';
import { requireAdmin, isAdminClaims } from '../src/middleware/auth';
import * as adminChallengeController from '../src/controllers/adminChallengeController';
import * as adminClubController from '../src/controllers/adminClubController';
import * as adminClubService from '../src/services/adminClubService';
import * as challengeService from '../src/services/challengeService';
import * as communityService from '../src/services/communityService';
import { supabase } from '../src/config/database';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res: Partial<Response> = {
    status: jest.fn().mockImplementation((code: number) => {
      statusCode = code;
      return res;
    }),
    json: jest.fn().mockImplementation((data: any) => {
      body = data;
      return res;
    }),
  };
  return { res: res as Response, getStatus: () => statusCode, getBody: () => body };
}

describe('Admin Authorization (requireAdmin)', () => {
  it('allows users with admin app_metadata or service_role claims and rejects user_metadata-only escalation', () => {
    expect(isAdminClaims({ sub: '1', id: '1', app_metadata: { is_admin: true } })).toBe(true);
    expect(isAdminClaims({ sub: '2', id: '2', app_metadata: { role: 'admin' } })).toBe(true);
    expect(isAdminClaims({ sub: '3', id: '3', user_metadata: { is_admin: true } })).toBe(false);
    expect(isAdminClaims({ sub: '4', id: '4', role: 'service_role' })).toBe(true);
    expect(isAdminClaims({ sub: '5', id: '5', user_metadata: { role: 'member' } })).toBe(false);
  });

  it('returns 403 for authenticated non-admin users', () => {
    const req = { user: { sub: 'u1', id: 'u1', email: 'user@example.com' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    requireAdmin(req, res, next);
    expect(getStatus()).toBe(403);
    expect(getBody().success).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next() for authorized admin users', () => {
    const req = {
      user: { sub: 'a1', id: 'a1', app_metadata: { is_admin: true, role: 'admin' } },
    } as unknown as Request;
    const { res } = createMockRes();
    const next = jest.fn();

    requireAdmin(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('POST /admin/challenges (Updated Admin Dashboard Contract)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates an official global challenge with base64 hero & challengeImage, all 7 rewardIds, and optional coHostClubId', async () => {
    const coHostUuid = '43bf4206-8d65-4f35-985e-5bb49dfa68c0';
    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: { id: coHostUuid, status: 'approved' },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const createSpy = jest.spyOn(challengeService, 'createChallenge').mockResolvedValueOnce({
      id: 'ch-1',
      title: 'Global 10K Streak',
      subtitle: 'Walk 10,000 steps daily',
      description: 'Daily step challenge across the globe.',
      rewardText: '₦100K Draw',
      rewardId: 'amethyst',
      heroImageBase64: 'https://storage.test/hero.png',
      challengeImage: 'https://storage.test/card.png',
      rules: ['Sync daily', 'No manual steps'],
      startAt: '2026-12-01T00:00:00.000Z',
      endAt: '2026-12-08T23:59:59.000Z',
      goalType: 'daily_step',
      goalValue: 10000,
      maxParticipants: 500,
      isOfficial: true,
      creatorType: 'sabi_sweat',
      hasPrizeDraw: true,
      prizeAmount: 100000,
      prizeCurrency: 'NGN',
      whoCanJoin: 'everyone',
      leaderboardVisibility: 'public',
      participantsCount: 0,
      joined: false,
      coHosts: [{ name: 'The Movers', clubId: coHostUuid }],
    } as any);

    const req = {
      user: { id: 'admin-1', sub: 'admin-1', app_metadata: { is_admin: true } },
      body: {
        title: 'Global 10K Streak',
        subtitle: 'Walk 10,000 steps daily',
        description: 'Daily step challenge across the globe.',
        goalType: 'daily_step',
        goalValue: 10000,
        startAt: '2026-12-01T00:00:00.000Z',
        endAt: '2026-12-08T23:59:59.000Z',
        rewardText: '₦100K Draw',
        rewardId: 'amethyst',
        heroImageBase64: SAMPLE_PNG_DATA_URL,
        challengeImage: SAMPLE_PNG_DATA_URL,
        rules: ['Sync daily', 'No manual steps'],
        coHostClubId: coHostUuid,
        maxParticipants: 500,
        whoCanJoin: 'everyone',
        leaderboardVisibility: 'public',
        isOfficial: false, // Attempt to tamper — must be overridden server-side to true
        creatorType: 'club', // Attempt to tamper — must be overridden server-side to sabi_sweat
        hostName: 'Sabi Sweat',
        hasPrizeDraw: true,
        prizeAmount: 100000,
        prizeCurrency: 'NGN',
      },
    } as unknown as Request;

    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminChallengeController.createAdminChallenge(req, res, next);

    expect(getStatus()).toBe(201);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Global 10K Streak',
        rewardId: 'amethyst',
        heroImageBase64: SAMPLE_PNG_DATA_URL,
        challengeImage: undefined,
        challengeImageBase64: SAMPLE_PNG_DATA_URL,
        country: undefined,
        region: undefined,
        cityTag: undefined,
        coHostClubId: coHostUuid,
        isOfficial: true,
        creatorType: 'sabi_sweat',
      }),
      'admin-1'
    );
    expect(getBody().country).toBeNull();
    expect(getBody().region).toBeNull();
    expect(getBody().isOfficial).toBe(true);
    expect(getBody().creatorType).toBe('sabi_sweat');
    fromSpy.mockRestore();
  });

  it('rejects titles > 35 chars, > 5 rules, invalid rewardId, invalid prize draw, and unsupported image MIME types', async () => {
    const cases = [
      {
        body: {
          title: 'This Challenge Title Is Definitely Way Over Thirty Five Chars',
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /35 characters/,
      },
      {
        body: {
          title: 'Valid Title',
          description: 'a'.repeat(251),
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /250 characters/,
      },
      {
        body: {
          title: 'Valid Title',
          rewardText: 'r'.repeat(31),
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /30 characters/,
      },
      {
        body: {
          title: 'Valid Title',
          rewardId: 'diamond_not_real',
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /rewardId must be one of/,
      },
      {
        body: {
          title: 'Valid Title',
          rules: ['1', '2', '3', '4', '5', '6'],
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /maximum of 5 rules/i,
      },
      {
        body: {
          title: 'Valid Title',
          hasPrizeDraw: true,
          prizeAmount: 0,
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /prizeAmount must be a positive number/,
      },
      {
        body: {
          title: 'Valid Title',
          heroImageBase64: 'data:application/pdf;base64,JVBERi0xLjQ=',
          startAt: '2026-12-01T00:00:00.000Z',
          endAt: '2026-12-08T23:59:59.000Z',
        },
        expectedMsg: /supported image type/,
      },
    ];

    for (const testCase of cases) {
      const req = {
        user: { id: 'admin-1', sub: 'admin-1', app_metadata: { is_admin: true } },
        body: testCase.body,
      } as unknown as Request;
      const { res, getStatus, getBody } = createMockRes();
      const next = jest.fn();

      await adminChallengeController.createAdminChallenge(req, res, next);
      expect(getStatus()).toBe(400);
      expect(getBody().message).toMatch(testCase.expectedMsg);
    }
  });
});

describe('Admin Clubs Management Endpoints (/admin/clubs)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('GET /admin/clubs validates locationScope and returns paginated data with overall summary', async () => {
    const spy = jest.spyOn(adminClubService, 'listAdminClubs').mockResolvedValueOnce({
      data: [
        {
          id: 'club-1',
          clubId: 'sabisweat-lagos',
          name: 'Sabi Sweat Lagos',
          tag: 'sabisweat-lagos',
          description: 'Official club',
          locationScope: 'multiple',
          locationText: 'Nigeria, UK',
          country: null,
          countryCode: null,
          regions: [],
          theme: 'green',
          isPrivate: false,
          isOfficial: true,
          isFeatured: false,
          featuredAt: null,
          memberCount: 42,
          profileImageUrl: 'https://cdn.test/p.jpg',
          coverImageUrl: 'https://cdn.test/c.jpg',
          status: 'active',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      total: 1,
      page: 1,
      size: 20,
      summary: { totalClubs: 15, officialClubs: 3, featuredClubs: 1, reportedClubs: 2 },
    });

    const req = { query: { search: 'lagos', status: 'active', page: '1', size: '20' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    const next = jest.fn();

    await adminClubController.listAdminClubs(req, res, next);

    expect(getStatus()).toBe(200);
    expect(spy).toHaveBeenCalledWith({
      search: 'lagos',
      locationScope: undefined,
      status: 'active',
      featured: undefined,
      page: 1,
      size: 20,
    });
    expect(getBody().data[0].locationScope).toBe('multiple');
    expect(getBody().data[0].status).toBe('active');
    expect(getBody().data[0].memberCount).toBe(42);
    expect(getBody().summary).toEqual({
      totalClubs: 15,
      officialClubs: 3,
      featuredClubs: 1,
      reportedClubs: 2,
    });
  });

  it('GET /admin/clubs rejects invalid locationScope or invalid status with 400', async () => {
    const req1 = { query: { locationScope: 'planet' } } as unknown as Request;
    const { res: res1, getStatus: getStatus1 } = createMockRes();
    await adminClubController.listAdminClubs(req1, res1, jest.fn());
    expect(getStatus1()).toBe(400);

    const req2 = { query: { status: 'deleted' } } as unknown as Request;
    const { res: res2, getStatus: getStatus2 } = createMockRes();
    await adminClubController.listAdminClubs(req2, res2, jest.fn());
    expect(getStatus2()).toBe(400);
  });

  it('maps DB club_status enum values cleanly to admin statuses and back', () => {
    expect(adminClubService.dbStatusToAdminStatus('approved')).toBe('active');
    expect(adminClubService.dbStatusToAdminStatus('pending')).toBe('pending');
    expect(adminClubService.dbStatusToAdminStatus('rejected')).toBe('declined');
    expect(adminClubService.adminStatusToDbStatus('active')).toBe('approved');
    expect(adminClubService.adminStatusToDbStatus('pending')).toBe('pending');
    expect(adminClubService.adminStatusToDbStatus('declined')).toBe('rejected');
  });

  it('GET /admin/clubs/:id returns full club details with createdBy, status, and declineReason', async () => {
    const clubUuid = '43bf4206-8d65-4f35-985e-5bb49dfa68c0';
    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: clubUuid,
                  name: 'Lagos Movers',
                  tag: 'lagos_movers',
                  description: 'Community walking group',
                  location_scope: 'single',
                  location_text: 'Lagos, Nigeria',
                  country: 'Nigeria',
                  country_code: 'NG',
                  regions: ['Lagos'],
                  theme: 'green',
                  is_private: false,
                  is_official: false,
                  profile_image_url: 'https://cdn.test/p.jpg',
                  cover_image_url: '',
                  status: 'pending',
                  decline_reason: null,
                  created_at: '2026-12-01T09:00:00.000Z',
                  created_by: 'creator-1',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'club_members') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ count: 7, error: null }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: 'creator-1',
                  first_name: 'Tami',
                  last_name: 'Akin',
                  username: 'tami',
                  email: 'tami@sabisweat.com',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = { params: { id: clubUuid } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminClubController.getAdminClubById(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(getBody()).toEqual({
      id: clubUuid,
      clubId: '@lagos_movers',
      name: 'Lagos Movers',
      tag: 'lagos_movers',
      description: 'Community walking group',
      locationScope: 'single',
      locationText: 'Lagos, Nigeria',
      country: 'Nigeria',
      countryCode: 'NG',
      regions: ['Lagos'],
      theme: 'green',
      isPrivate: false,
      isOfficial: false,
      isFeatured: false,
      featuredAt: null,
      memberCount: 7,
      profileImageUrl: 'https://cdn.test/p.jpg',
      coverImageUrl: null,
      status: 'pending',
      declineReason: null,
      createdAt: '2026-12-01T09:00:00.000Z',
      createdBy: {
        id: 'creator-1',
        displayName: 'Tami Akin',
        username: 'tami',
        email: 'tami@sabisweat.com',
      },
    });
    fromSpy.mockRestore();
  });

  it('PATCH /admin/clubs/:id/status approves (active -> approved) and declines (declined -> rejected) with reason', async () => {
    const clubUuid = '43bf4206-8d65-4f35-985e-5bb49dfa68c0';
    const updateMock = jest.fn().mockReturnValue({
      eq: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: clubUuid,
              name: 'Lagos Movers',
              tag: 'lagos_movers',
              description: 'Community walking group',
              location_scope: 'single',
              location_text: 'Lagos, Nigeria',
              country: 'Nigeria',
              country_code: 'NG',
              regions: ['Lagos'],
              theme: 'green',
              is_private: false,
              is_official: false,
              profile_image_url: null,
              cover_image_url: null,
              status: 'rejected',
              decline_reason: 'Duplicate club name',
              created_at: '2026-12-01T09:00:00.000Z',
              created_by: null,
            },
            error: null,
          }),
        }),
      }),
    });

    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: { id: clubUuid, status: 'pending' },
                error: null,
              }),
            }),
          }),
          update: updateMock,
        } as any;
      }
      if (table === 'club_members') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ count: 1, error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = {
      params: { id: clubUuid },
      body: { status: 'declined', reason: 'Duplicate club name' },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminClubController.updateAdminClubStatus(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'rejected',
        approved_at: null,
        decline_reason: 'Duplicate club name',
      })
    );
    expect(getBody().status).toBe('declined');
    expect(getBody().declineReason).toBe('Duplicate club name');

    // Invalid moderation status (e.g. pending) rejected with 400
    const badReq = {
      params: { id: clubUuid },
      body: { status: 'pending' },
    } as unknown as Request;
    const { res: badRes, getStatus: badStatus } = createMockRes();
    await adminClubController.updateAdminClubStatus(badReq, badRes, jest.fn());
    expect(badStatus()).toBe(400);

    fromSpy.mockRestore();
  });

  it('POST /admin/clubs creates an official approved club via communityService.createClub', async () => {
    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            ilike: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const createClubSpy = jest.spyOn(communityService, 'createClub').mockResolvedValueOnce({
      id: 'club-new-1',
      clubId: 'sabisweat-lagos',
      name: 'Sabi Sweat Lagos',
      description: 'Official walking club in Lagos.',
      tag: 'sabisweat-lagos',
      locationScope: 'single',
      locationText: 'Lagos, Nigeria',
      country: 'Nigeria',
      countryCode: 'NG',
      regions: ['Lagos'],
      countries: null,
      coverImageUrl: 'https://storage.test/cover.png',
      profileImageUrl: 'https://storage.test/profile.png',
      theme: 'green',
      isOfficial: true,
      status: 'approved',
      membersCount: 1,
      joinStatus: 'joined',
      isAdmin: true,
      isPrivate: false,
      membersCanPost: false,
      showLeaderboard: true,
      isInviteOnly: false,
      requiresApproval: false,
      createdAt: '2026-12-01T00:00:00.000Z',
    });

    const req = {
      user: { id: 'admin-1', sub: 'admin-1', app_metadata: { is_admin: true } },
      body: {
        name: 'Sabi Sweat Lagos',
        clubId: 'sabisweat-lagos',
        description: 'Official walking club in Lagos.',
        tag: 'brand',
        locationScope: 'single',
        locationText: 'Lagos, Nigeria',
        country: 'Nigeria',
        countryCode: 'NG',
        regions: ['Lagos'],
        isPrivate: false,
        isOfficial: true,
        theme: 'green',
        profileImageBase64: SAMPLE_PNG_DATA_URL,
        heroImageBase64: SAMPLE_PNG_DATA_URL,
      },
    } as unknown as Request;

    const { res, getStatus, getBody } = createMockRes();
    await adminClubController.createAdminClub(req, res, jest.fn());

    expect(getStatus()).toBe(201);
    expect(createClubSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Sabi Sweat Lagos',
        clubId: 'sabisweat-lagos',
        locationScope: 'single',
        country: 'Nigeria',
        countryCode: 'NG',
        isOfficial: true,
        isPrivate: false,
        profileImageBase64: SAMPLE_PNG_DATA_URL,
        heroImageBase64: SAMPLE_PNG_DATA_URL,
      }),
      expect.objectContaining({ id: 'admin-1' }),
      { approveImmediately: true, allowOfficial: true, allowFeatured: true }
    );
    expect(getBody().data.isOfficial).toBe(true);
    expect(getBody().data.status).toBe('active');
    expect(getBody().data.coverImageUrl).toBe('https://storage.test/cover.png');
    expect(getBody().data.profileImageUrl).toBe('https://storage.test/profile.png');
    fromSpy.mockRestore();
  });

  it('POST /admin/clubs returns 409 when clubId already exists', async () => {
    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            ilike: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: { id: 'existing-id', tag: 'sabisweat-lagos' },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = {
      user: { id: 'admin-1', sub: 'admin-1', app_metadata: { is_admin: true } },
      body: {
        name: 'Duplicate Club',
        clubId: 'sabisweat-lagos',
        description: 'Duplicate handle test',
        locationScope: 'global',
        locationText: 'Global',
      },
    } as unknown as Request;

    const { res, getStatus, getBody } = createMockRes();
    await adminClubController.createAdminClub(req, res, jest.fn());

    expect(getStatus()).toBe(409);
    expect(getBody().message).toMatch(/already exists/i);
    fromSpy.mockRestore();
  });

  it('GET /admin/clubs/reports retrieves mobile-submitted reports with club and safe reporter info', async () => {
    const fromSpy = jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'club_reports') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              order: jest.fn().mockReturnValue({
                range: jest.fn().mockResolvedValue({
                  data: [
                    {
                      id: 'rep-1',
                      club_id: 'club-1',
                      reporter_id: 'user-1',
                      reason: 'spam_scams_promotions',
                      reported_sections: ['club_name', 'club_description'],
                      details: 'Unauthorized spam links',
                      status: 'pending',
                      created_at: '2026-12-01T08:00:00.000Z',
                    },
                  ],
                  count: 1,
                  error: null,
                }),
              }),
            }),
          }),
        } as any;
      }
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [
                {
                  id: 'club-1',
                  name: 'Spammy Club',
                  tag: 'spammy_club',
                  profile_image_url: 'https://cdn.test/club.jpg',
                  cover_image_url: null,
                },
              ],
              error: null,
            }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [
                {
                  id: 'user-1',
                  first_name: 'Ada',
                  last_name: 'Okafor',
                  username: 'ada_moves',
                  email: 'ada@example.com',
                },
              ],
              error: null,
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = { query: { status: 'pending', page: '1', size: '20' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminClubController.listAdminClubReports(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    const body = getBody();
    expect(body.total).toBe(1);
    expect(body.page).toBe(1);
    expect(body.size).toBe(20);
    expect(body.data[0]).toEqual({
      id: 'rep-1',
      clubId: 'club-1',
      clubName: 'Spammy Club',
      clubTag: 'spammy_club',
      clubImageUrl: 'https://cdn.test/club.jpg',
      reason: 'spam_scams_promotions',
      reportedSections: ['club_name', 'club_description'],
      details: 'Unauthorized spam links',
      status: 'pending',
      createdAt: '2026-12-01T08:00:00.000Z',
      reportedBy: {
        id: 'user-1',
        displayName: 'Ada Okafor',
        username: 'ada_moves',
        email: 'ada@example.com',
      },
    });
    fromSpy.mockRestore();
  });

  it('GET /admin/clubs/reports rejects invalid status filter with 400', async () => {
    const req = { query: { status: 'archived' } } as unknown as Request;
    const { res, getStatus } = createMockRes();
    await adminClubController.listAdminClubReports(req, res, jest.fn());
    expect(getStatus()).toBe(400);
  });
});

describe('Official Sabi Sweat challenge host logo resolution', () => {
  it('defaults to the official Sabi Sweat logo URL for admin/official challenges with no club or custom logo', () => {
    const resolved = challengeService.resolveChallengeHostLogoUrl({
      clubLogoUrl: null,
      hostLogoUrl: null,
      hostClubId: null,
      isOfficial: true,
      creatorType: 'sabi_sweat',
    });

    expect(resolved).toBe(challengeService.getOfficialSabiSweatLogoUrl());
    expect(resolved).toContain('/storage/v1/object/public/community-images/brand/sabi-sweat-logo.png');
  });

  it('preserves explicit hostLogoUrl or clubLogoUrl when present', () => {
    expect(
      challengeService.resolveChallengeHostLogoUrl({
        clubLogoUrl: 'https://cdn.test/club-logo.png',
        hostLogoUrl: null,
        hostClubId: 'club-123',
        isOfficial: false,
        creatorType: 'club',
      })
    ).toBe('https://cdn.test/club-logo.png');

    expect(
      challengeService.resolveChallengeHostLogoUrl({
        clubLogoUrl: null,
        hostLogoUrl: 'https://cdn.test/custom-host.png',
        hostClubId: null,
        isOfficial: true,
        creatorType: 'sabi_sweat',
      })
    ).toBe('https://cdn.test/custom-host.png');
  });

  it('returns undefined for club-hosted challenges without a club logo so initials still work', () => {
    expect(
      challengeService.resolveChallengeHostLogoUrl({
        clubLogoUrl: null,
        hostLogoUrl: null,
        hostClubId: 'club-123',
        isOfficial: false,
        creatorType: 'club',
      })
    ).toBeUndefined();
  });
});

describe('Featured Challenges & Featured Clubs (2.5)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('PATCH /admin/challenges/:id/featured features an active/upcoming challenge', async () => {
    const futureEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const startAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    let capturedPatch: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: 'ch-active',
                  title: 'Lagos 10K Sprint',
                  start_at: startAt,
                  end_at: futureEnd,
                  is_featured: false,
                  featured_at: null,
                },
                error: null,
              }),
            }),
          }),
          update: jest.fn().mockImplementation((patch: any) => {
            capturedPatch = patch;
            return {
              eq: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                      id: 'ch-active',
                      title: 'Lagos 10K Sprint',
                      start_at: startAt,
                      end_at: futureEnd,
                      is_featured: patch.is_featured,
                      featured_at: patch.featured_at,
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }),
        } as any;
      }
      return {} as any;
    });

    const req = {
      params: { id: 'ch-active' },
      body: { isFeatured: true },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminChallengeController.updateAdminChallengeFeatured(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(capturedPatch.is_featured).toBe(true);
    expect(typeof capturedPatch.featured_at).toBe('string');
    expect(getBody().success).toBe(true);
    expect(getBody().data).toMatchObject({
      id: 'ch-active',
      title: 'Lagos 10K Sprint',
      isFeatured: true,
    });
  });

  it('PATCH /admin/challenges/:id/featured rejects featuring an ended challenge with 400', async () => {
    const pastStart = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const pastEnd = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

    jest.spyOn(supabase, 'from').mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ch-ended',
              title: 'Past Challenge',
              start_at: pastStart,
              end_at: pastEnd,
              is_featured: false,
            },
            error: null,
          }),
        }),
      }),
    }) as any);

    const req = {
      params: { id: 'ch-ended' },
      body: { isFeatured: true },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminChallengeController.updateAdminChallengeFeatured(req, res, jest.fn());

    expect(getStatus()).toBe(400);
    expect(getBody().message).toContain('Only active or upcoming challenges can be featured');
  });

  it('PATCH /admin/challenges/:id/featured allows unfeaturing an ended challenge', async () => {
    const pastStart = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const pastEnd = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

    jest.spyOn(supabase, 'from').mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: {
              id: 'ch-ended',
              title: 'Past Challenge',
              start_at: pastStart,
              end_at: pastEnd,
              is_featured: true,
              featured_at: pastStart,
            },
            error: null,
          }),
        }),
      }),
      update: jest.fn().mockImplementation((patch: any) => ({
        eq: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            maybeSingle: jest.fn().mockResolvedValue({
              data: {
                id: 'ch-ended',
                title: 'Past Challenge',
                start_at: pastStart,
                end_at: pastEnd,
                is_featured: patch.is_featured,
                featured_at: patch.featured_at,
              },
              error: null,
            }),
          }),
        }),
      })),
    }) as any);

    const req = {
      params: { id: 'ch-ended' },
      body: { isFeatured: false },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminChallengeController.updateAdminChallengeFeatured(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(getBody().data.isFeatured).toBe(false);
    expect(getBody().data.featuredAt).toBeNull();
  });

  it('PATCH /admin/challenges/:id/featured rejects non-boolean isFeatured with 400', async () => {
    const req = {
      params: { id: 'ch-1' },
      body: { isFeatured: 'yes' },
    } as unknown as Request;
    const { res, getStatus } = createMockRes();

    await adminChallengeController.updateAdminChallengeFeatured(req, res, jest.fn());
    expect(getStatus()).toBe(400);
  });

  it('GET /admin/challenges/overview supports status=active_or_upcoming and featured=true filters', async () => {
    const gteSpy = jest.fn().mockReturnThis();
    const eqSpy = jest.fn().mockReturnThis();
    const queryChain: any = {
      gte: gteSpy,
      eq: eqSpy,
      order: jest.fn().mockReturnThis(),
      range: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'ch-feat',
            title: 'Featured Sprint',
            start_at: '2026-12-10T00:00:00.000Z',
            end_at: '2026-12-20T00:00:00.000Z',
            is_official: true,
            is_featured: true,
            featured_at: '2026-12-08T12:00:00.000Z',
            creator_type: 'sabi_sweat',
          },
        ],
        count: 1,
        error: null,
      }),
    };

    jest.spyOn(supabase, 'from').mockReturnValue({
      select: jest.fn().mockReturnValue(queryChain),
    } as any);

    const req = {
      query: { status: 'active_or_upcoming', featured: 'true', page: '1', size: '20' },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminChallengeController.getAdminChallengeOverview(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(gteSpy).toHaveBeenCalledWith('end_at', expect.any(String));
    expect(eqSpy).toHaveBeenCalledWith('is_featured', true);
    expect(getBody().challenges[0].isFeatured).toBe(true);
    expect(getBody().challenges[0].featuredAt).toBe('2026-12-08T12:00:00.000Z');
  });

  it('GET /admin/challenges/overview rejects invalid featured filter with 400', async () => {
    const req = { query: { featured: 'maybe' } } as unknown as Request;
    const { res, getStatus } = createMockRes();
    await adminChallengeController.getAdminChallengeOverview(req, res, jest.fn());
    expect(getStatus()).toBe(400);
  });

  it('PATCH /admin/clubs/:id/featured features an active (approved) club', async () => {
    const clubUuid = '11111111-1111-4111-8111-111111111111';
    const clubRow = {
      id: clubUuid,
      name: 'The Movers',
      tag: 'themovers',
      description: 'Daily walkers',
      location_scope: 'global',
      location_text: 'Global',
      theme: 'green',
      is_private: false,
      is_official: true,
      is_featured: false,
      featured_at: null,
      status: 'approved',
      created_at: '2026-11-01T00:00:00.000Z',
      created_by: null,
    };

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({ data: clubRow, error: null }),
            }),
          }),
          update: jest.fn().mockImplementation((patch: any) => ({
            eq: jest.fn().mockReturnValue({
              select: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({
                  data: {
                    ...clubRow,
                    is_featured: patch.is_featured,
                    featured_at: patch.featured_at,
                  },
                  error: null,
                }),
              }),
            }),
          })),
        } as any;
      }
      if (table === 'club_members') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ count: 42, error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = {
      params: { id: clubUuid },
      body: { isFeatured: true },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminClubController.updateAdminClubFeatured(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(getBody().isFeatured).toBe(true);
    expect(typeof getBody().featuredAt).toBe('string');
    expect(getBody().memberCount).toBe(42);
  });

  it('PATCH /admin/clubs/:id/featured rejects featuring a pending club with 400', async () => {
    const clubUuid = '22222222-2222-4222-8222-222222222222';
    jest.spyOn(supabase, 'from').mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          maybeSingle: jest.fn().mockResolvedValue({
            data: { id: clubUuid, name: 'Pending Club', status: 'pending' },
            error: null,
          }),
        }),
      }),
    } as any);

    const req = {
      params: { id: clubUuid },
      body: { isFeatured: true },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminClubController.updateAdminClubFeatured(req, res, jest.fn());

    expect(getStatus()).toBe(400);
    expect(getBody().message).toContain('Only active (approved) clubs can be featured');
  });

  it('PATCH /admin/clubs/:id/featured rejects non-boolean isFeatured with 400', async () => {
    const req = {
      params: { id: 'club-1' },
      body: { isFeatured: 'true' },
    } as unknown as Request;
    const { res, getStatus } = createMockRes();

    await adminClubController.updateAdminClubFeatured(req, res, jest.fn());
    expect(getStatus()).toBe(400);
  });

  it('GET /admin/clubs rejects invalid featured filter with 400', async () => {
    const req = { query: { featured: 'yes' } } as unknown as Request;
    const { res, getStatus } = createMockRes();

    await adminClubController.listAdminClubs(req, res, jest.fn());
    expect(getStatus()).toBe(400);
  });

  it('GET /admin/clubs/:id/members returns members without email/phone PII ordered admins first', async () => {
    const clubUuid = '33333333-3333-4333-8333-333333333333';
    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({ data: { id: clubUuid }, error: null }),
            }),
          }),
        } as any;
      }
      if (table === 'club_members') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              order: jest.fn().mockResolvedValue({
                data: [
                  { user_id: 'u-member', role: 'member', joined_at: '2026-11-20T10:15:00.000Z' },
                  { user_id: 'u-admin', role: 'admin', joined_at: '2026-11-01T08:00:00.000Z' },
                ],
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'profiles') {
        return {
          select: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue({
              data: [
                { id: 'u-member', first_name: 'John', last_name: 'Smith', username: 'johnsmith', city: 'Lagos', region: 'Lagos' },
                { id: 'u-admin', first_name: 'Ada', last_name: 'Okafor', username: 'ada_moves', city: null, region: 'Abuja' },
              ],
              error: null,
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = { params: { id: clubUuid } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();

    await adminClubController.listAdminClubMembers(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(getBody()).toEqual({
      success: true,
      total: 2,
      data: [
        {
          userId: 'u-admin',
          displayName: 'Ada Okafor',
          username: 'ada_moves',
          role: 'admin',
          city: 'Abuja',
          joinedAt: '2026-11-01T08:00:00.000Z',
        },
        {
          userId: 'u-member',
          displayName: 'John Smith',
          username: 'johnsmith',
          role: 'member',
          city: 'Lagos',
          joinedAt: '2026-11-20T10:15:00.000Z',
        },
      ],
    });
    expect(getBody().data[0].email).toBeUndefined();
    expect(getBody().data[0].phone).toBeUndefined();
  });

  it('GET /admin/challenges/overview sorts descending by created_at (newest to oldest)', async () => {
    const orderSpy = jest.fn().mockReturnThis();
    const queryChain: any = {
      order: orderSpy,
      range: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'ch-newest',
            title: 'Newest Challenge',
            start_at: '2027-01-01T00:00:00.000Z',
            end_at: '2027-01-31T23:59:59.000Z',
            created_at: '2026-12-20T12:00:00.000Z',
          },
        ],
        count: 1,
        error: null,
      }),
    };

    jest.spyOn(supabase, 'from').mockReturnValue({
      select: jest.fn().mockReturnValue(queryChain),
    } as any);

    const req = { query: { status: 'all', page: '1', size: '10' } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminChallengeController.getAdminChallengeOverview(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(orderSpy).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(getBody().challenges[0].createdAt).toBe('2026-12-20T12:00:00.000Z');
  });

  it('GET /admin/challenges/:id returns full edit parity fields and coHostClub summary', async () => {
    const challengeUuid = '55555555-5555-4555-8555-555555555555';
    const coHostUuid = '66666666-6666-4666-8666-666666666666';

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              single: jest.fn().mockResolvedValue({
                data: {
                  id: challengeUuid,
                  title: 'Feel It',
                  subtitle: 'Move together',
                  description: 'Holiday streak challenge',
                  start_at: '2026-12-23T00:00:00.000Z',
                  end_at: '2027-01-03T23:59:00.000Z',
                  goal_type: 'daily_step',
                  goal_value: 10000,
                  reward_id: 'emerald',
                  reward_text: 'Emerald Badge',
                  challenge_image: 'https://cdn.test/card.png',
                  hero_image_url: 'https://cdn.test/hero.png',
                  rules: ['Sync daily'],
                  goals: ['Hit 10k'],
                  country: 'Nigeria',
                  region: 'Lagos',
                  city_tag: 'Lagos',
                  max_participants: 250,
                  has_prize_draw: true,
                  prize_amount: 50000,
                  prize_currency: 'NGN',
                  co_host_club_id: coHostUuid,
                  published: true,
                  visible: true,
                  is_official: true,
                  is_featured: false,
                  creator_type: 'sabi_sweat',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({
                data: {
                  id: coHostUuid,
                  name: 'The Movers',
                  profile_image_url: 'https://cdn.test/movers.png',
                  location_text: 'Lagos, Nigeria',
                },
                error: null,
              }),
            }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = { params: { id: challengeUuid } } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminChallengeController.getAdminChallengeById(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(getBody()).toMatchObject({
      id: challengeUuid,
      rewardId: 'emerald',
      challengeImage: 'https://cdn.test/card.png',
      challengeImageUrl: 'https://cdn.test/card.png',
      rules: ['Sync daily'],
      goalType: 'daily_step',
      country: 'Nigeria',
      region: 'Lagos',
      cityTag: 'Lagos',
      maxParticipants: 250,
      hasPrizeDraw: true,
      prizeAmount: 50000,
      prizeCurrency: 'NGN',
      coHostClubId: coHostUuid,
      coHostClub: {
        id: coHostUuid,
        name: 'The Movers',
        badgeUrl: 'https://cdn.test/movers.png',
        locationText: 'Lagos, Nigeria',
      },
      published: true,
      visible: true,
    });
  });

  it('PATCH /admin/challenges/:id persists published, visible, goalType, rules, location, and prize fields', async () => {
    const challengeUuid = '77777777-7777-4777-8777-777777777777';
    let capturedUpdates: any = null;

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'challenges') {
        return {
          update: jest.fn((updates: any) => {
            capturedUpdates = updates;
            return {
              eq: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: {
                      id: challengeUuid,
                      title: 'Updated Challenge',
                      start_at: '2026-12-23T00:00:00.000Z',
                      end_at: '2027-01-03T23:59:00.000Z',
                      ...updates,
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }),
        } as any;
      }
      return {} as any;
    });

    const req = {
      params: { id: challengeUuid },
      body: {
        title: 'Updated Challenge',
        goalType: 'steps_goal',
        goalValue: 150000,
        rewardId: 'sapphire',
        challengeImage: 'https://cdn.test/new-card.png',
        rules: ['Rule 1', 'Rule 2'],
        country: 'United Kingdom',
        region: 'London',
        cityTag: 'London',
        maxParticipants: 300,
        hasPrizeDraw: true,
        prizeAmount: 250,
        prizeCurrency: 'gbp',
        published: false,
        visible: false,
      },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminChallengeController.updateAdminChallenge(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(capturedUpdates).toMatchObject({
      title: 'Updated Challenge',
      goal_type: 'steps_goal',
      goal_value: 150000,
      reward_id: 'sapphire',
      challenge_image: 'https://cdn.test/new-card.png',
      rules: ['Rule 1', 'Rule 2'],
      country: 'United Kingdom',
      region: 'London',
      city_tag: 'London',
      max_participants: 300,
      has_prize_draw: true,
      prize_amount: 250,
      prize_currency: 'GBP',
      published: false,
      visible: false,
    });
    expect(getBody().published).toBe(false);
    expect(getBody().visible).toBe(false);
    expect(getBody().prizeCurrency).toBe('GBP');
  });

  it('PATCH /admin/clubs/:id updates club fields cleanly and enforces unique clubId', async () => {
    const clubUuid = '88888888-8888-4888-8888-888888888888';
    let capturedPatch: any = null;
    const existingClub = {
      id: clubUuid,
      name: 'Old Name',
      tag: 'old_handle',
      description: 'Old bio',
      location_scope: 'single',
      location_text: 'Lagos, Nigeria',
      country: 'Nigeria',
      country_code: 'NG',
      regions: ['Lagos'],
      theme: 'green',
      is_private: false,
      is_official: false,
      is_featured: false,
      featured_at: null,
      profile_image_url: 'https://cdn.test/old-p.png',
      cover_image_url: 'https://cdn.test/old-c.png',
      status: 'approved',
      created_at: '2026-12-01T00:00:00.000Z',
      created_by: null,
    };

    jest.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'clubs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({ data: existingClub, error: null }),
            }),
            ilike: jest.fn().mockReturnValue({
              neq: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
          update: jest.fn((patch: any) => {
            capturedPatch = patch;
            return {
              eq: jest.fn().mockReturnValue({
                select: jest.fn().mockReturnValue({
                  maybeSingle: jest.fn().mockResolvedValue({
                    data: { ...existingClub, ...patch },
                    error: null,
                  }),
                }),
              }),
            };
          }),
        } as any;
      }
      if (table === 'club_members') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ count: 15, error: null }),
          }),
        } as any;
      }
      return {} as any;
    });

    const req = {
      params: { id: clubUuid },
      body: {
        name: 'London Walkers',
        clubId: '@london_walkers',
        description: 'Official London club',
        locationScope: 'single',
        locationText: 'London, United Kingdom',
        country: 'United Kingdom',
        countryCode: 'gb',
        regions: ['London'],
        isPrivate: true,
        isOfficial: true,
        theme: 'purple',
      },
    } as unknown as Request;
    const { res, getStatus, getBody } = createMockRes();
    await adminClubController.updateAdminClub(req, res, jest.fn());

    expect(getStatus()).toBe(200);
    expect(capturedPatch).toMatchObject({
      name: 'London Walkers',
      tag: 'london_walkers',
      description: 'Official London club',
      location_scope: 'single',
      location_text: 'London, United Kingdom',
      country: 'United Kingdom',
      country_code: 'GB',
      regions: ['London'],
      is_private: true,
      is_official: true,
      theme: 'purple',
    });
    expect(getBody().success).toBe(true);
    expect(getBody().data).toMatchObject({
      id: clubUuid,
      name: 'London Walkers',
      country: 'United Kingdom',
      regions: ['London'],
      locationScope: 'single',
      theme: 'purple',
    });
  });
});
