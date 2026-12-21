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
import { uploadValidatedBase64Image } from '../utils/imageUpload';

const CLUBS_TABLE = 'clubs';
const CLUB_MEMBERS_TABLE = 'club_members';
const CLUB_REPORTS_TABLE = 'club_reports';
const PROFILES_TABLE = 'profiles';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AdminClubStatus = 'active' | 'pending' | 'declined';
export type DbClubStatus = 'approved' | 'pending' | 'rejected';

export const VALID_CLUB_LOCATION_SCOPES = new Set<ClubLocationScope>(['single', 'multiple', 'global']);
export const VALID_ADMIN_CLUB_STATUSES = new Set<AdminClubStatus>(['active', 'pending', 'declined']);
export const VALID_CLUB_MODERATION_STATUSES = new Set<'active' | 'declined'>(['active', 'declined']);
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

/**
 * Translates PostgreSQL public.club_status ENUM ('approved' | 'pending' | 'rejected')
 * to Admin Dashboard status ('active' | 'pending' | 'declined') without mutating the DB ENUM
 * or breaking mobile queries (`status.eq.approved`).
 */
export function dbStatusToAdminStatus(dbStatus: unknown): AdminClubStatus {
  const normalized = String(dbStatus ?? '').toLowerCase();
  if (normalized === 'approved' || normalized === 'active') return 'active';
  if (normalized === 'rejected' || normalized === 'declined') return 'declined';
  if (normalized === 'pending') return 'pending';
  return 'active';
}

export function adminStatusToDbStatus(adminStatus: AdminClubStatus): DbClubStatus {
  if (adminStatus === 'active') return 'approved';
  if (adminStatus === 'declined') return 'rejected';
  return 'pending';
}

export interface AdminClubCreator {
  id: string;
  displayName: string;
  username: string;
  email: string;
}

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
  isFeatured: boolean;
  featuredAt: string | null;
  memberCount: number;
  profileImageUrl: string | null;
  coverImageUrl: string | null;
  status: AdminClubStatus;
  createdAt: string;
}

export interface AdminClubDetail extends AdminClubItem {
  declineReason: string | null;
  createdBy: AdminClubCreator | null;
}

export interface AdminClubsSummary {
  totalClubs: number;
  officialClubs: number;
  featuredClubs: number;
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
  isFeatured?: boolean;
  theme: string;
  profileImageBase64?: string;
  heroImageBase64?: string;
}

export interface AdminUpdateClubInput {
  name?: string;
  clubId?: string;
  description?: string;
  tag?: string;
  locationScope?: ClubLocationScope;
  locationText?: string | null;
  country?: string | null;
  countryCode?: string | null;
  regions?: string[];
  isPrivate?: boolean;
  isOfficial?: boolean;
  isFeatured?: boolean;
  theme?: string;
  profileImageBase64?: string | null;
  heroImageBase64?: string | null;
  profileImageUrl?: string | null;
  coverImageUrl?: string | null;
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

export interface AdminClubMemberItem {
  userId: string;
  displayName: string;
  username: string | null;
  role: string;
  city: string | null;
  joinedAt: string | null;
}

export interface AdminClubMembersResponse {
  total: number;
  data: AdminClubMemberItem[];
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
  const [totalRes, officialRes, featuredRes, reportsRes] = await Promise.all([
    supabase.from(CLUBS_TABLE).select('*', { count: 'exact', head: true }),
    supabase
      .from(CLUBS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('is_official', true),
    supabase
      .from(CLUBS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('is_featured', true),
    supabase.from(CLUB_REPORTS_TABLE).select('club_id'),
  ]);

  const totalClubs = !totalRes.error && typeof totalRes.count === 'number' ? totalRes.count : 0;
  const officialClubs =
    !officialRes.error && typeof officialRes.count === 'number' ? officialRes.count : 0;
  const featuredClubs =
    !featuredRes.error && typeof featuredRes.count === 'number' ? featuredRes.count : 0;

  let reportedClubs = 0;
  if (!reportsRes.error && Array.isArray(reportsRes.data)) {
    reportedClubs = new Set(
      reportsRes.data.map((r: any) => r.club_id).filter((id: unknown) => typeof id === 'string')
    ).size;
  }

  return { totalClubs, officialClubs, featuredClubs, reportedClubs };
}

/**
 * GET /admin/clubs
 * Paginated list of clubs with server-side search, locationScope filter, status filter,
 * accurate member counts, and overall dataset summary stats.
 */
export async function listAdminClubs(params: {
  search?: string;
  locationScope?: ClubLocationScope;
  status?: AdminClubStatus;
  featured?: boolean;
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

  if (params.status) {
    query = query.eq('status', adminStatusToDbStatus(params.status));
  }

  if (params.featured !== undefined) {
    query = query.eq('is_featured', params.featured);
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
    isFeatured: Boolean(club.is_featured),
    featuredAt: club.featured_at ?? null,
    memberCount: memberCounts.get(club.id) ?? 0,
    profileImageUrl: normalizeImageUrl(club.profile_image_url),
    coverImageUrl: normalizeImageUrl(club.cover_image_url),
    status: dbStatusToAdminStatus(club.status),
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

async function resolveClubRowByIdOrHandle(idOrHandle: string): Promise<any | null> {
  const trimmed = idOrHandle.trim();
  if (UUID_REGEX.test(trimmed)) {
    const { data, error } = await supabase
      .from(CLUBS_TABLE)
      .select('*')
      .eq('id', trimmed)
      .maybeSingle();
    if (error) throw error;
    return data ?? null;
  }

  const sanitizedTag = trimmed.replace(/^@/, '');
  const { data, error } = await supabase
    .from(CLUBS_TABLE)
    .select('*')
    .ilike('tag', sanitizedTag)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

async function buildAdminClubDetail(club: any): Promise<AdminClubDetail> {
  const [memberCountRes, creatorRes] = await Promise.all([
    supabase
      .from(CLUB_MEMBERS_TABLE)
      .select('*', { count: 'exact', head: true })
      .eq('club_id', club.id),
    club.created_by
      ? supabase
          .from(PROFILES_TABLE)
          .select('id, first_name, last_name, username, email')
          .eq('id', club.created_by)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const memberCount =
    !memberCountRes.error && typeof memberCountRes.count === 'number'
      ? memberCountRes.count
      : (typeof club.members_count === 'number' ? club.members_count : 0);

  let createdBy: AdminClubCreator | null = null;
  if (club.created_by) {
    const creator = !creatorRes.error ? creatorRes.data : null;
    const displayName =
      [creator?.first_name, creator?.last_name].filter(Boolean).join(' ').trim() ||
      creator?.username ||
      'Unknown User';

    createdBy = {
      id: creator?.id || club.created_by,
      displayName,
      username: creator?.username || '',
      email: creator?.email || '',
    };
  }

  const rawDeclineReason =
    typeof club.decline_reason === 'string' && club.decline_reason.trim()
      ? club.decline_reason.trim()
      : null;

  return {
    id: club.id,
    clubId: club.tag ? (club.tag.startsWith('@') ? club.tag : `@${club.tag}`) : club.id,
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
    isFeatured: Boolean(club.is_featured),
    featuredAt: club.featured_at ?? null,
    memberCount,
    profileImageUrl: normalizeImageUrl(club.profile_image_url),
    coverImageUrl: normalizeImageUrl(club.cover_image_url),
    status: dbStatusToAdminStatus(club.status),
    declineReason: rawDeclineReason,
    createdAt: club.created_at,
    createdBy,
  };
}

/**
 * GET /admin/clubs/:id
 * Fetch full details for a single club including memberCount, status, declineReason, and createdBy.
 */
export async function getAdminClubById(clubIdOrHandle: string): Promise<AdminClubDetail | null> {
  const club = await resolveClubRowByIdOrHandle(clubIdOrHandle);
  if (!club) return null;
  return buildAdminClubDetail(club);
}

/**
 * GET /admin/clubs/:id/members
 * Lists members of a club for the Admin Club Members modal.
 * Deliberately excludes email/phone PII to respect Sabi Team personalDataAccess rules.
 */
export async function listAdminClubMembers(
  clubIdOrHandle: string
): Promise<AdminClubMembersResponse | null> {
  const club = await resolveClubRowByIdOrHandle(clubIdOrHandle);
  if (!club) return null;

  const { data: memberRows, error } = await supabase
    .from(CLUB_MEMBERS_TABLE)
    .select('user_id, role, joined_at')
    .eq('club_id', club.id)
    .order('joined_at', { ascending: false });

  if (error) throw error;
  const rows = memberRows ?? [];
  if (rows.length === 0) {
    return { total: 0, data: [] };
  }

  const userIds = [...new Set(rows.map((r: any) => r.user_id).filter(Boolean))];
  const { data: profiles, error: profilesErr } = await supabase
    .from(PROFILES_TABLE)
    .select('id, first_name, last_name, username, city, region')
    .in('id', userIds);

  if (profilesErr) throw profilesErr;
  const profilesMap = new Map<string, any>((profiles ?? []).map((p: any) => [p.id, p]));

  const sortedRows = [...rows].sort((a: any, b: any) => {
    const aIsAdmin = a.role === 'admin' || a.role === 'owner' ? 0 : 1;
    const bIsAdmin = b.role === 'admin' || b.role === 'owner' ? 0 : 1;
    if (aIsAdmin !== bIsAdmin) return aIsAdmin - bIsAdmin;
    const aTime = a.joined_at ? new Date(a.joined_at).getTime() : 0;
    const bTime = b.joined_at ? new Date(b.joined_at).getTime() : 0;
    return bTime - aTime;
  });

  const data: AdminClubMemberItem[] = sortedRows.map((row: any) => {
    const profile = profilesMap.get(row.user_id);
    const fullName = [profile?.first_name, profile?.last_name]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' ')
      .trim();
    const username =
      typeof profile?.username === 'string' && profile.username.trim()
        ? profile.username.trim()
        : null;
    const city =
      (typeof profile?.city === 'string' && profile.city.trim()) ||
      (typeof profile?.region === 'string' && profile.region.trim()) ||
      null;

    return {
      userId: row.user_id,
      displayName: fullName || username || 'Unknown User',
      username,
      role: row.role || 'member',
      city,
      joinedAt: row.joined_at ?? null,
    };
  });

  return {
    total: data.length,
    data,
  };
}

/**
 * PATCH /admin/clubs/:id/status
 * Approve ('active' -> DB 'approved') or decline ('declined' -> DB 'rejected') a club.
 * Persists optional decline_reason when supported by the schema (with safe fallback if not yet migrated).
 */
export async function updateAdminClubStatus(
  clubIdOrHandle: string,
  input: { status: 'active' | 'declined'; reason?: string }
): Promise<AdminClubDetail> {
  const existing = await resolveClubRowByIdOrHandle(clubIdOrHandle);
  if (!existing) {
    throw { status: 404, message: 'Club not found' };
  }

  const dbStatus = adminStatusToDbStatus(input.status);
  const patch: Record<string, any> = {
    status: dbStatus,
    approved_at: dbStatus === 'approved' ? new Date().toISOString() : null,
    decline_reason: dbStatus === 'rejected' ? (input.reason ?? null) : null,
    ...(dbStatus === 'rejected' ? { is_featured: false, featured_at: null } : {}),
  };

  let { data: updated, error } = await supabase
    .from(CLUBS_TABLE)
    .update(patch)
    .eq('id', existing.id)
    .select('*')
    .maybeSingle();

  // Safe fallback if migration 044 (decline_reason) or 046 (is_featured) has not been executed yet
  if (
    error &&
    (error.message?.includes('decline_reason') ||
      error.message?.includes('is_featured') ||
      error.message?.includes('featured_at'))
  ) {
    if (error.message?.includes('decline_reason')) delete patch.decline_reason;
    if (error.message?.includes('is_featured') || error.message?.includes('featured_at')) {
      delete patch.is_featured;
      delete patch.featured_at;
    }
    const retry = await supabase
      .from(CLUBS_TABLE)
      .update(patch)
      .eq('id', existing.id)
      .select('*')
      .maybeSingle();
    updated = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  if (!updated) {
    throw { status: 404, message: 'Club not found' };
  }

  // Reflect submitted reason in response even if decline_reason column fallback was triggered
  if (dbStatus === 'rejected' && updated.decline_reason === undefined) {
    updated.decline_reason = input.reason ?? null;
  }

  return buildAdminClubDetail(updated);
}

/**
 * PATCH /admin/clubs/:id/featured
 * Marks or unmarks a club as featured on the mobile Discover tab.
 * Only active (DB 'approved') clubs can be set to isFeatured: true.
 */
export async function updateAdminClubFeatured(
  clubIdOrHandle: string,
  input: { isFeatured: boolean }
): Promise<AdminClubDetail> {
  const existing = await resolveClubRowByIdOrHandle(clubIdOrHandle);
  if (!existing) {
    throw { status: 404, message: 'Club not found' };
  }

  if (input.isFeatured && dbStatusToAdminStatus(existing.status) !== 'active') {
    throw { status: 400, message: 'Only active (approved) clubs can be featured' };
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error } = await supabase
    .from(CLUBS_TABLE)
    .update({
      is_featured: input.isFeatured,
      featured_at: input.isFeatured ? nowIso : null,
    })
    .eq('id', existing.id)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!updated) {
    throw { status: 404, message: 'Club not found' };
  }

  return buildAdminClubDetail(updated);
}

/**
 * PATCH /admin/clubs/:id
 * Updates editable club metadata and uploads optional replacement profile/cover images.
 */
export async function updateAdminClub(
  clubIdOrHandle: string,
  input: AdminUpdateClubInput
): Promise<AdminClubDetail> {
  const existing = await resolveClubRowByIdOrHandle(clubIdOrHandle);
  if (!existing) {
    throw { status: 404, message: 'Club not found' };
  }

  const patch: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (input.name !== undefined) {
    patch.name = input.name;
  }
  if (input.description !== undefined) {
    patch.description = input.description;
  }

  const rawHandleInput = input.clubId !== undefined ? input.clubId : input.tag;
  if (rawHandleInput !== undefined) {
    const sanitizedClubId = rawHandleInput.trim().replace(/^@/, '').toLowerCase();
    const { data: dupClub, error: dupError } = await supabase
      .from(CLUBS_TABLE)
      .select('id, tag')
      .ilike('tag', sanitizedClubId)
      .neq('id', existing.id)
      .maybeSingle();

    if (dupError) throw dupError;
    if (dupClub) {
      throw { status: 409, message: `A club with clubId '${sanitizedClubId}' already exists` };
    }
    patch.tag = sanitizedClubId;
  }

  const effectiveScope = input.locationScope ?? normalizeLocationScope(existing.location_scope);
  const effectiveCountry =
    input.country !== undefined ? (input.country ?? null) : (existing.country ?? null);

  if (effectiveScope === 'single' && !effectiveCountry) {
    throw { status: 400, message: "country is required when locationScope is 'single'" };
  }

  if (input.locationScope !== undefined) {
    patch.location_scope = input.locationScope;
  }

  if (effectiveScope === 'global') {
    if (input.locationScope === 'global' || input.country !== undefined) {
      patch.country = null;
      patch.country_code = null;
      patch.regions = [];
    }
    if (input.locationText !== undefined) {
      patch.location_text = input.locationText ?? 'Global';
    } else if (input.locationScope === 'global') {
      patch.location_text = 'Global';
    }
  } else {
    if (input.country !== undefined) {
      patch.country = input.country ?? null;
    }
    if (input.countryCode !== undefined) {
      patch.country_code = input.countryCode ?? null;
    }
    if (input.regions !== undefined) {
      patch.regions = input.regions;
    }
    if (input.locationText !== undefined) {
      patch.location_text = input.locationText ?? '';
    }
  }

  if (input.theme !== undefined) {
    patch.theme = input.theme;
  }
  if (input.isPrivate !== undefined) {
    patch.is_private = input.isPrivate;
  }
  if (input.isOfficial !== undefined) {
    patch.is_official = input.isOfficial;
  }
  if (input.isFeatured !== undefined) {
    if (input.isFeatured && dbStatusToAdminStatus(existing.status) !== 'active') {
      throw { status: 400, message: 'Only active (approved) clubs can be featured' };
    }
    patch.is_featured = input.isFeatured;
    patch.featured_at = input.isFeatured ? new Date().toISOString() : null;
  }

  if (input.profileImageBase64 === null || input.profileImageUrl === null) {
    patch.profile_image_url = null;
  } else if (typeof input.profileImageBase64 === 'string' && input.profileImageBase64.trim()) {
    const trimmed = input.profileImageBase64.trim();
    patch.profile_image_url = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : await uploadValidatedBase64Image(`clubs/${existing.id}`, 'profile', trimmed, 'profileImageBase64');
  } else if (typeof input.profileImageUrl === 'string' && input.profileImageUrl.trim()) {
    patch.profile_image_url = input.profileImageUrl.trim();
  }

  if (input.heroImageBase64 === null || input.coverImageUrl === null) {
    patch.cover_image_url = null;
  } else if (typeof input.heroImageBase64 === 'string' && input.heroImageBase64.trim()) {
    const trimmed = input.heroImageBase64.trim();
    patch.cover_image_url = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : await uploadValidatedBase64Image(`clubs/${existing.id}`, 'cover', trimmed, 'heroImageBase64');
  } else if (typeof input.coverImageUrl === 'string' && input.coverImageUrl.trim()) {
    patch.cover_image_url = input.coverImageUrl.trim();
  }

  let { data: updated, error } = await supabase
    .from(CLUBS_TABLE)
    .update(patch)
    .eq('id', existing.id)
    .select('*')
    .maybeSingle();

  if (
    error &&
    (error.message?.includes('location_scope') ||
      error.message?.includes('is_official') ||
      error.message?.includes('is_featured') ||
      error.message?.includes('featured_at'))
  ) {
    if (error.message?.includes('location_scope')) {
      delete patch.location_scope;
      delete patch.country;
      delete patch.country_code;
      delete patch.regions;
    }
    if (error.message?.includes('is_official')) delete patch.is_official;
    if (error.message?.includes('is_featured') || error.message?.includes('featured_at')) {
      delete patch.is_featured;
      delete patch.featured_at;
    }

    const retry = await supabase
      .from(CLUBS_TABLE)
      .update(patch)
      .eq('id', existing.id)
      .select('*')
      .maybeSingle();
    updated = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  if (!updated) {
    throw { status: 404, message: 'Club not found' };
  }

  return buildAdminClubDetail(updated);
}

/**
 * POST /admin/clubs
 * Creates a club via the existing communityService.createClub pipeline with uniqueness check on clubId,
 * immediate approval (status: 'active' / DB 'approved') so it appears in the mobile app right away,
 * and server-authorized isOfficial support.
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
      isFeatured: input.isFeatured,
      theme: input.theme,
      profileImageBase64: input.profileImageBase64,
      heroImageBase64: input.heroImageBase64,
    },
    adminUser,
    {
      approveImmediately: true,
      allowOfficial: true,
      allowFeatured: true,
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
    isFeatured: Boolean(created.isFeatured),
    featuredAt: created.featuredAt ?? null,
    memberCount: created.membersCount ?? 1,
    profileImageUrl: normalizeImageUrl(created.profileImageUrl),
    coverImageUrl: normalizeImageUrl(created.coverImageUrl),
    status: dbStatusToAdminStatus(created.status),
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
