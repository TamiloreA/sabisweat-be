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
