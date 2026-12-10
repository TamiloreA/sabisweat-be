/**
 * Official Sabi Sweat team accounts whose regular community posts render with
 * the branded green official card and official display name.
 *
 * Emails are matched strictly server-side and NEVER exposed in public API responses.
 */

interface OfficialAuthorConfig {
  displayName: string;
}

const OFFICIAL_TEAM_POST_ACCOUNTS: Record<string, OfficialAuthorConfig> = {
  'precious@sabisweat.com': {
    displayName: 'Precious from Sabi Sweat',
  },
};

const EXCLUDED_TRIVIA_LEADERBOARD_USERNAMES = new Set<string>([
  'precious_sabisweat',
]);

export interface OfficialAuthorMeta {
  isOfficial: boolean;
  officialDisplayName?: string;
}

export function resolveOfficialAuthorMeta(email?: string | null): OfficialAuthorMeta {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalized) return { isOfficial: false };
  const match = OFFICIAL_TEAM_POST_ACCOUNTS[normalized];
  if (!match) return { isOfficial: false };
  return {
    isOfficial: true,
    officialDisplayName: match.displayName,
  };
}

/**
 * Official Sabi Sweat team accounts are excluded from public Trivia Leaderboard
 * standings and participant counts so staff can test live rounds without
 * appearing in community rankings.
 */
export function isExcludedFromTriviaLeaderboard(profile?: {
  email?: string | null;
  username?: string | null;
} | null): boolean {
  if (!profile) return false;
  if (resolveOfficialAuthorMeta(profile.email).isOfficial) return true;
  const normalizedUsername =
    typeof profile.username === 'string' ? profile.username.trim().toLowerCase() : '';
  return Boolean(
    normalizedUsername && EXCLUDED_TRIVIA_LEADERBOARD_USERNAMES.has(normalizedUsername)
  );
}
