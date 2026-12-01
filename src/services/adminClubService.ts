/**
 * Admin Club Service
 *
 * Reuses existing `clubs`, `club_members`, `club_reports`, and `profiles` tables
 * as well as `communityService.createClub` so admin-created clubs and mobile clubs
 * share a single source of truth and Supabase Storage pipeline.
 */

import { supabase } from '../config/database';
import type { AuthClaims } from '../middleware/auth';
import type { ClubLocationScope } from '../models/communityModel';
import * as communityService from './communityService';

const CLUBS_TABLE = 'clubs';
const CLUB_MEMBERS_TABLE = 'club_members';
const CLUB_REPORTS_TABLE = 'club_reports';
const PROFILES_TABLE = 'profiles';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const VALID_CLUB_LOCATION_SCOPES = new Set<ClubLocationScope>(['single', 'multiple', 'global']);
export const VALID_CLUB_THEMES = new Set([
  'green',
  'orange',
  'purple',
  'blue',
  'pink',
  'yellow',
  'dark',
  'white',
]);
export const VALID_CLUB_REPORT_STATUSES = new Set(['pending', 'reviewed', 'resolved']);

export interface AdminClubItem {
  id: string;
  clubId: string;
  name: string;
  tag: string;
  description: string;
  locationScope: ClubLocationScope;
  locationText: string;
  country: string | null;
  countryCode: string | null;
  regions: string[];
  theme: string;
  isPrivate: boolean;
  isOfficial: boolean;
  memberCount: number;
  profileImageUrl: string | null;
  coverImageUrl: string | null;
  status?: string;
  createdAt: string;
}

export interface AdminClubsSummary {
  totalClubs: number;
  officialClubs: number;
  reportedClubs: number;
}

export interface AdminClubsListResponse {
  data: AdminClubItem[];
  total: number;
  page: number;
  size: number;
  summary: AdminClubsSummary;
}

export interface AdminCreateClubInput {
  name: string;
  clubId: string;
  description: string;
  tag?: string;
  locationScope: ClubLocationScope;
  locationText: string;
  country?: string;
  countryCode?: string;
  regions?: string[];
  isPrivate: boolean;
  isOfficial: boolean;
  theme: string;
  profileImageBase64?: string;
  heroImageBase64?: string;
}

export interface AdminClubReportItem {
  id: string;
  clubId: string;
  clubName: string;
  clubTag: string;
  clubImageUrl: string | null;
  reason: string;
  reportedSections: string[];
  details: string | null;
  status: string;
  createdAt: string;
  reportedBy: {
    id: string;
    displayName: string;
    username: string;
    email: string;
  };
}

export interface AdminClubReportsResponse {
  data: AdminClubReportItem[];
  total: number;
  page: number;
  size: number;
}

function normalizeImageUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeLocationScope(raw: unknown): ClubLocationScope {
  if (raw === 'single' || raw === 'multiple' || raw === 'global') {
    return raw;
  }
  return 'global';
}

function sanitizePostgrestSearch(raw: string): string {
  // Strip PostgREST filter syntax characters so .or() stays safe and deterministic
  return raw.replace(/[,()*%]/g, '').trim();
}

async function fetchAdminClubsSummary(): Promise<AdminClubsSummary> {
  const [totalRes, officialRes, reportsRes] = await Promise.all([
    supabase.from(CLUBS_TABLE).select('*', { count: 'exact', head: true }),
    supabase
      .from(CLUBS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('is_official', true),
    supabase.from(CLUB_REPORTS_TABLE).select('club_id'),
  ]);

  const totalClubs = !totalRes.error && typeof totalRes.count === 'number' ? totalRes.count : 0;
  const officialClubs =
    !officialRes.error && typeof officialRes.count === 'number' ? officialRes.count : 0;

  let reportedClubs = 0;
  if (!reportsRes.error && Array.isArray(reportsRes.data)) {
    reportedClubs = new Set(
      reportsRes.data.map((r: any) => r.club_id).filter((id: unknown) => typeof id === 'string')
    ).size;
  }

  return { totalClubs, officialClubs, reportedClubs };
}

/**
 * GET /admin/clubs
 * Paginated list of clubs with server-side search, locationScope filter, accurate member counts,
 * and overall dataset summary stats.
 */
export async function listAdminClubs(params: {
  search?: string;
  locationScope?: ClubLocationScope;
  page?: number;
  size?: number;
}): Promise<AdminClubsListResponse> {
  const page = Math.max(1, params.page ?? 1);
  const size = Math.min(100, Math.max(1, params.size ?? 20));
  const from = (page - 1) * size;
  const to = from + size - 1;

  let query = supabase
    .from(CLUBS_TABLE)
    .select('*', { count: 'exact' });

  if (params.locationScope) {
    query = query.eq('location_scope', params.locationScope);
  }

  if (params.search && params.search.trim()) {
    const rawSearch = params.search.trim();
    const cleaned = sanitizePostgrestSearch(rawSearch);
    const cleanedHandle = cleaned.replace(/^@/, '');

    if (UUID_REGEX.test(rawSearch)) {
      query = query.or(`id.eq.${rawSearch},name.ilike.%${cleaned}%,tag.ilike.%${cleanedHandle}%`);
    } else if (cleaned) {
      query = query.or(`name.ilike.%${cleaned}%,tag.ilike.%${cleanedHandle}%`);
    }
  }

  const [clubsRes, summary] = await Promise.all([
    query.order('created_at', { ascending: false }).range(from, to),
    fetchAdminClubsSummary(),
  ]);

  if (clubsRes.error) throw clubsRes.error;

  const rows = clubsRes.data ?? [];
  const total = clubsRes.count ?? rows.length;

  // Fetch accurate member counts per club on the current page in parallel
  const memberCountEntries = await Promise.all(
    rows.map(async (club: any) => {
      try {
        const { count, error } = await supabase
          .from(CLUB_MEMBERS_TABLE)
          .select('*', { count: 'exact', head: true })
          .eq('club_id', club.id);
        if (!error && typeof count === 'number') {
          return [club.id, count] as const;
        }
      } catch {
        // fallback below
      }
      return [club.id, typeof club.members_count === 'number' ? club.members_count : 0] as const;
    })
  );
  const memberCounts = new Map<string, number>(memberCountEntries);

  const data: AdminClubItem[] = rows.map((club: any) => ({
    id: club.id,
    clubId: club.tag || club.id,
    name: club.name || '',
    tag: club.tag || '',
    description: club.description || '',
    locationScope: normalizeLocationScope(club.location_scope),
    locationText: club.location_text || '',
    country: club.country ?? null,
    countryCode: club.country_code ?? null,
    regions: Array.isArray(club.regions) ? club.regions : [],
    theme: club.theme || 'green',
    isPrivate: Boolean(club.is_private),
    isOfficial: Boolean(club.is_official),
    memberCount: memberCounts.get(club.id) ?? 0,
    profileImageUrl: normalizeImageUrl(club.profile_image_url),
    coverImageUrl: normalizeImageUrl(club.cover_image_url),
    status: club.status || 'approved',
    createdAt: club.created_at,
  }));

  return {
    data,
    total,
    page,
    size,
    summary,
  };
}

/**
 * POST /admin/clubs
 * Creates a club via the existing communityService.createClub pipeline with uniqueness check on clubId,
 * immediate approval so it appears in the mobile app right away, and server-authorized isOfficial support.
 */
export async function createAdminClub(
  input: AdminCreateClubInput,
  adminUser: AuthClaims
): Promise<AdminClubItem> {
  const sanitizedClubId = input.clubId.trim().replace(/^@/, '').toLowerCase();

  // Enforce unique clubId (stored in clubs.tag, case-insensitive)
  const { data: existingClub, error: dupError } = await supabase
    .from(CLUBS_TABLE)
    .select('id, tag')
    .ilike('tag', sanitizedClubId)
    .maybeSingle();

  if (dupError) throw dupError;
  if (existingClub) {
    throw { status: 409, message: `A club with clubId '${sanitizedClubId}' already exists` };
  }

  const created = await communityService.createClub(
    {
      name: input.name,
      clubId: sanitizedClubId,
      description: input.description,
      tag: input.tag,
      locationScope: input.locationScope,
      locationText: input.locationText,
      country: input.locationScope === 'global' ? undefined : input.country,
      countryCode: input.locationScope === 'global' ? undefined : input.countryCode,
      regions: input.locationScope === 'global' ? [] : (input.regions ?? []),
      isPrivate: input.isPrivate,
      isOfficial: input.isOfficial,
      theme: input.theme,
      profileImageBase64: input.profileImageBase64,
      heroImageBase64: input.heroImageBase64,
    },
    adminUser,
    {
      approveImmediately: true,
      allowOfficial: true,
    }
  );

  return {
    id: created.id,
    clubId: created.clubId || sanitizedClubId,
    name: created.name,
    tag: created.tag,
    description: created.description,
    locationScope: created.locationScope,
    locationText: created.locationText,
    country: created.country ?? null,
    countryCode: created.countryCode ?? null,
    regions: Array.isArray(created.regions) ? created.regions : [],
    theme: created.theme,
    isPrivate: Boolean(created.isPrivate),
    isOfficial: Boolean(created.isOfficial),
    memberCount: created.membersCount ?? 1,
    profileImageUrl: normalizeImageUrl(created.profileImageUrl),
    coverImageUrl: normalizeImageUrl(created.coverImageUrl),
    status: created.status,
    createdAt: created.createdAt,
  };
}

/**
 * GET /admin/clubs/reports
 * Retrieves user-submitted club reports from `public.club_reports` (created by POST /community/clubs/:id/report)
 * with associated club info, safe reporter profile info, optional status filter, and server-side pagination.
 */
export async function listAdminClubReports(params: {
  status?: string;
  page?: number;
  size?: number;
}): Promise<AdminClubReportsResponse> {
  const page = Math.max(1, params.page ?? 1);
  const size = Math.min(100, Math.max(1, params.size ?? 20));
  const from = (page - 1) * size;
  const to = from + size - 1;

  let query = supabase
    .from(CLUB_REPORTS_TABLE)
    .select('id, club_id, reporter_id, reason, reported_sections, details, status, created_at', {
      count: 'exact',
    });

  if (params.status && params.status !== 'all') {
    query = query.eq('status', params.status);
  }

  const { data: reports, count, error } = await query
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return { data: [], total: 0, page, size };
    }
    throw error;
  }

  const rows = reports ?? [];
  const total = count ?? rows.length;

  if (rows.length === 0) {
    return { data: [], total, page, size };
  }

  const clubIds = [...new Set(rows.map((r: any) => r.club_id).filter(Boolean))];
  const reporterIds = [...new Set(rows.map((r: any) => r.reporter_id).filter(Boolean))];

  const [clubsRes, profilesRes] = await Promise.all([
    clubIds.length > 0
      ? supabase
          .from(CLUBS_TABLE)
          .select('id, name, tag, profile_image_url, cover_image_url')
          .in('id', clubIds)
      : Promise.resolve({ data: [], error: null }),
    reporterIds.length > 0
      ? supabase
          .from(PROFILES_TABLE)
          .select('id, first_name, last_name, username, email')
          .in('id', reporterIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (clubsRes.error) throw clubsRes.error;
  if (profilesRes.error) throw profilesRes.error;

  const clubsMap = new Map<string, any>((clubsRes.data ?? []).map((c: any) => [c.id, c]));
  const profilesMap = new Map<string, any>((profilesRes.data ?? []).map((p: any) => [p.id, p]));

  const data: AdminClubReportItem[] = rows.map((report: any) => {
    const club = clubsMap.get(report.club_id);
    const reporter = profilesMap.get(report.reporter_id);
    const displayName =
      [reporter?.first_name, reporter?.last_name].filter(Boolean).join(' ').trim() ||
      reporter?.username ||
      'Unknown User';

    return {
      id: report.id,
      clubId: report.club_id,
      clubName: club?.name || 'Unknown Club',
      clubTag: club?.tag || '',
      clubImageUrl: normalizeImageUrl(club?.profile_image_url) || normalizeImageUrl(club?.cover_image_url),
      reason: report.reason || '',
      reportedSections: Array.isArray(report.reported_sections) ? report.reported_sections : [],
      details: typeof report.details === 'string' && report.details.trim() ? report.details : null,
      status: report.status || 'pending',
      createdAt: report.created_at,
      reportedBy: {
        id: report.reporter_id,
        displayName,
        username: reporter?.username || '',
        email: reporter?.email || '',
      },
    };
  });

  return {
    data,
    total,
    page,
    size,
  };
}
