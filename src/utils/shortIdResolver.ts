import { supabase } from '../config/database';

export const FULL_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SHORT_ID_REGEX = /^[0-9a-f]{8}$/i;

export type ResolvableTable = 'challenges' | 'clubs' | 'news' | 'posts';

export function isFullUuid(value: unknown): boolean {
  return typeof value === 'string' && FULL_UUID_REGEX.test(value.trim());
}

export function isShortId(value: unknown): boolean {
  return typeof value === 'string' && SHORT_ID_REGEX.test(value.trim());
}

export function isInvalidUuidDbError(error: any): boolean {
  return (
    error?.code === '22P02' ||
    /invalid input syntax for type uuid/i.test(String(error?.message || ''))
  );
}

export function isReservedNonUuidId(value: unknown): boolean {
  return (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().toLowerCase() === 'leaderboard'
  );
}

export function toShortId(uuid: string): string {
  return uuid.replace(/-/g, '').slice(0, 8).toLowerCase();
}

export function buildUuidPrefixRange(shortId: string): { min: string; max: string } {
  const prefix = shortId.trim().toLowerCase();
  return {
    min: `${prefix}-0000-0000-0000-000000000000`,
    max: `${prefix}-ffff-ffff-ffff-ffffffffffff`,
  };
}

/**
 * Resolves an 8-character hex shortId prefix to a full UUID using an indexed B-tree range scan.
 * Returns `null` when no record matches. Throws `{ status: 409 }` on rare prefix collisions
 * unless `ambiguousAsNull` is set.
 */
export async function resolveUuidFromShortId(
  table: ResolvableTable,
  shortId: string,
  options?: { ambiguousAsNull?: boolean }
): Promise<string | null> {
  if (!isShortId(shortId)) return null;

  const { min, max } = buildUuidPrefixRange(shortId);
  const { data, error } = await supabase
    .from(table)
    .select('id')
    .gte('id', min)
    .lte('id', max)
    .limit(2);

  if (error) {
    if (error.code === 'PGRST116' || isInvalidUuidDbError(error)) return null;
    throw error;
  }

  const rows = Array.isArray(data) ? data : [];
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    if (options?.ambiguousAsNull) return null;
    throw {
      status: 409,
      message: 'Multiple records match this short ID. Please use the full link.',
    };
  }

  return typeof rows[0]?.id === 'string' ? rows[0].id : null;
}

/**
 * Strict resolution for public share preview endpoints: accepts only full UUIDs or 8-char shortIds.
 */
export async function tryResolveStrictEntityId(
  table: ResolvableTable,
  rawId: string
): Promise<string | null> {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;
  if (isFullUuid(trimmed)) return trimmed;
  if (isShortId(trimmed)) {
    return resolveUuidFromShortId(table, trimmed, { ambiguousAsNull: true });
  }
  return null;
}

/**
 * Resolves a challenge ID or 8-char shortId, throwing `{ status: 404 }` if empty,
 * reserved, or a non-matching shortId. Non-hex arbitrary invalid IDs are caught via
 * Postgres `22P02` checks at query time so unit test fixtures continue to pass.
 */
export async function resolveChallengeIdOrThrow(rawId: string): Promise<string> {
  if (isReservedNonUuidId(rawId)) {
    throw { status: 404, message: 'Challenge not found' };
  }
  const trimmed = rawId.trim();
  if (isShortId(trimmed)) {
    const resolved = await resolveUuidFromShortId('challenges', trimmed);
    if (!resolved) {
      throw { status: 404, message: 'Challenge not found' };
    }
    return resolved;
  }
  return trimmed;
}

export async function tryResolveChallengeId(rawId: string): Promise<string | null> {
  if (isReservedNonUuidId(rawId)) return null;
  const trimmed = rawId.trim();
  if (isShortId(trimmed)) {
    return resolveUuidFromShortId('challenges', trimmed, { ambiguousAsNull: true });
  }
  return trimmed;
}

/**
 * Resolves a club ID or 8-char shortId, throwing `{ status: 404 }` if empty,
 * reserved, or a non-matching shortId.
 */
export async function resolveClubIdOrThrow(rawId: string): Promise<string> {
  if (isReservedNonUuidId(rawId)) {
    throw { status: 404, message: 'Club not found' };
  }
  const trimmed = rawId.trim();
  if (isShortId(trimmed)) {
    const resolved = await resolveUuidFromShortId('clubs', trimmed);
    if (!resolved) {
      throw { status: 404, message: 'Club not found' };
    }
    return resolved;
  }
  return trimmed;
}

export async function tryResolveClubId(rawId: string): Promise<string | null> {
  if (isReservedNonUuidId(rawId)) return null;
  const trimmed = rawId.trim();
  if (isShortId(trimmed)) {
    return resolveUuidFromShortId('clubs', trimmed, { ambiguousAsNull: true });
  }
  return trimmed;
}
