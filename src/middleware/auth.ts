import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { supabase } from '../config/database';

export interface AuthClaims {
  sub: string;
  id: string;
  email?: string;
  role?: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  app_metadata?: Record<string, any>;
  user_metadata?: Record<string, any>;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthClaims;
  token?: string;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface CachedJwkEntry {
  kid?: string;
  alg?: string;
  key: crypto.KeyObject;
}

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const JWKS_REFRESH_COOLDOWN_MS = 30 * 1000; // 30 seconds between forced refreshes on unknown kid
const CLOCK_SKEW_SECONDS = 5;

let cachedJwks: { fetchedAt: number; keys: CachedJwkEntry[] } | null = null;
let lastForcedRefreshAt = 0;
let inFlightJwksFetch: Promise<CachedJwkEntry[]> | null = null;

export function clearJwksCache(): void {
  cachedJwks = null;
  lastForcedRefreshAt = 0;
  inFlightJwksFetch = null;
}

function resolveJwksUrl(): string | null {
  const explicit = process.env.SUPABASE_JWKS_URL?.trim();
  if (explicit) return explicit;
  const baseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  if (baseUrl) return `${baseUrl}/auth/v1/.well-known/jwks.json`;
  return null;
}

function getAllowedIssuers(): Set<string> {
  const issuers = new Set<string>();
  const addOrigin = (rawUrl?: string) => {
    if (!rawUrl) return;
    try {
      const origin = new URL(rawUrl.trim()).origin;
      issuers.add(`${origin}/auth/v1`);
    } catch {
      // Ignore malformed URLs
    }
  };

  addOrigin(process.env.SUPABASE_URL);
  addOrigin(process.env.SUPABASE_JWKS_URL);
  addOrigin(process.env.SUPABASE_MEDIA_URL || 'https://auth.sabisweat.com');
  addOrigin('https://auth.sabisweat.com');

  const extra = (process.env.SUPABASE_ALLOWED_ISSUERS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const iss of extra) {
    issuers.add(iss);
  }

  return issuers;
}

async function fetchJwksKeys(forceRefresh = false): Promise<CachedJwkEntry[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && now - cachedJwks.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cachedJwks.keys;
  }

  if (forceRefresh && now - lastForcedRefreshAt < JWKS_REFRESH_COOLDOWN_MS && cachedJwks) {
    return cachedJwks.keys;
  }

  if (inFlightJwksFetch) {
    return inFlightJwksFetch;
  }

  const jwksUrl = resolveJwksUrl();
  if (!jwksUrl) {
    return cachedJwks?.keys ?? [];
  }

  if (forceRefresh) {
    lastForcedRefreshAt = now;
  }

  inFlightJwksFetch = (async () => {
    const res = await fetch(jwksUrl, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch JWKS (${res.status})`);
    }
    const body = (await res.json()) as { keys?: Array<Record<string, any>> };
    const entries: CachedJwkEntry[] = [];

    for (const jwk of body.keys ?? []) {
      try {
        const key = crypto.createPublicKey({ key: jwk as any, format: 'jwk' });
        entries.push({
          kid: typeof jwk.kid === 'string' ? jwk.kid : undefined,
          alg: typeof jwk.alg === 'string' ? jwk.alg : undefined,
          key,
        });
      } catch {
        // Skip unsupported JWK entries
      }
    }

    cachedJwks = { fetchedAt: Date.now(), keys: entries };
    return entries;
  })();

  try {
    return await inFlightJwksFetch;
  } finally {
    inFlightJwksFetch = null;
  }
}

function parseJwtSegment<T>(segment: string): T | null {
  try {
    const decoded = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function verifyAsymmetricSignature(
  alg: string,
  signingInput: Buffer,
  signature: Buffer,
  publicKey: crypto.KeyObject
): boolean {
  try {
    switch (alg) {
      case 'ES256':
        return crypto.verify(
          'sha256',
          signingInput,
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          signature
        );
      case 'ES384':
        return crypto.verify(
          'sha384',
          signingInput,
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          signature
        );
      case 'ES512':
        return crypto.verify(
          'sha512',
          signingInput,
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          signature
        );
      case 'RS256':
        return crypto.verify('sha256', signingInput, publicKey, signature);
      case 'RS384':
        return crypto.verify('sha384', signingInput, publicKey, signature);
      case 'RS512':
        return crypto.verify('sha512', signingInput, publicKey, signature);
      case 'EdDSA':
        return crypto.verify(null, signingInput, publicKey, signature);
      default:
        return false;
    }
  } catch {
    return false;
  }
}

function verifyHmacSignature(
  alg: string,
  signingInput: Buffer,
  signature: Buffer,
  secret: string
): boolean {
  const hashAlg =
    alg === 'HS256' ? 'sha256' : alg === 'HS384' ? 'sha384' : alg === 'HS512' ? 'sha512' : null;
  if (!hashAlg) return false;

  const expected = crypto.createHmac(hashAlg, secret).update(signingInput).digest();
  if (expected.length !== signature.length) return false;
  return crypto.timingSafeEqual(expected, signature);
}

function validateTemporalClaims(
  claims: Omit<AuthClaims, 'id'>
): { ok: true } | { ok: false; message: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof claims.exp === 'number' && claims.exp < nowSec - CLOCK_SKEW_SECONDS) {
    return { ok: false, message: 'Token expired' };
  }
  if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 60) {
    return { ok: false, message: 'Token not yet valid' };
  }
  return { ok: true };
}

export type VerifyTokenResult =
  | { valid: true; claims: AuthClaims }
  | { valid: false; message: string };

/**
 * Cryptographically verifies a Bearer JWT against Supabase's JWKS public keys
 * (ES256/RS256/EdDSA), or against `SUPABASE_JWT_SECRET` / Supabase Auth `getUser()`
 * for HS256 tokens. Rejects unsigned (`alg: none`), tampered, or expired tokens.
 */
export async function verifySupabaseJwt(token: string): Promise<VerifyTokenResult> {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, message: 'Invalid token' };
  }

  const header = parseJwtSegment<JwtHeader>(parts[0]);
  const payload = parseJwtSegment<Omit<AuthClaims, 'id'>>(parts[1]);

  if (!header?.alg || !payload || typeof payload.sub !== 'string' || !payload.sub) {
    return { valid: false, message: 'Invalid token' };
  }

  const alg = header.alg;
  if (alg.toLowerCase() === 'none') {
    return { valid: false, message: 'Invalid token' };
  }

  // Validate expiry/nbf early before network calls where applicable
  const temporal = validateTemporalClaims(payload);
  if (!temporal.ok) {
    return { valid: false, message: temporal.message };
  }

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  let signatureBuf: Buffer;
  try {
    signatureBuf = Buffer.from(parts[2], 'base64url');
  } catch {
    return { valid: false, message: 'Invalid token' };
  }
  if (signatureBuf.length === 0) {
    return { valid: false, message: 'Invalid token' };
  }

  // 1. Asymmetric algorithms verified against cached Supabase JWKS
  if (
    alg === 'ES256' ||
    alg === 'ES384' ||
    alg === 'ES512' ||
    alg === 'RS256' ||
    alg === 'RS384' ||
    alg === 'RS512' ||
    alg === 'EdDSA'
  ) {
    // Check issuer against allowed Supabase project origins (including custom domain auth.sabisweat.com)
    if (typeof payload.iss === 'string' && payload.iss.trim()) {
      const normalizedIss = payload.iss.trim().replace(/\/+$/, '');
      const allowedIssuers = getAllowedIssuers();
      if (allowedIssuers.size > 0 && !allowedIssuers.has(normalizedIss)) {
        return { valid: false, message: 'Invalid token issuer' };
      }
    }

    let keys: CachedJwkEntry[];
    try {
      keys = await fetchJwksKeys(false);
    } catch {
      return { valid: false, message: 'Unable to verify token' };
    }

    const selectCandidates = (allKeys: CachedJwkEntry[]) => {
      if (header.kid) {
        return allKeys.filter((k) => k.kid === header.kid);
      }
      return allKeys.filter((k) => !k.alg || k.alg === alg);
    };

    let candidates = selectCandidates(keys);
    if (candidates.length === 0 && header.kid) {
      // Handle Supabase key rotation: force-refresh JWKS once (cooldown-guarded)
      try {
        keys = await fetchJwksKeys(true);
        candidates = selectCandidates(keys);
      } catch {
        return { valid: false, message: 'Unable to verify token' };
      }
    }

    const verified = candidates.some((entry) =>
      verifyAsymmetricSignature(alg, signingInput, signatureBuf, entry.key)
    );
    if (!verified) {
      return { valid: false, message: 'Invalid token signature' };
    }

    return { valid: true, claims: { ...payload, id: payload.sub } };
  }

  // 2. Symmetric HMAC algorithms (HS256/HS384/HS512)
  if (alg === 'HS256' || alg === 'HS384' || alg === 'HS512') {
    const jwtSecret = process.env.SUPABASE_JWT_SECRET?.trim();
    if (jwtSecret) {
      if (!verifyHmacSignature(alg, signingInput, signatureBuf, jwtSecret)) {
        return { valid: false, message: 'Invalid token signature' };
      }
      return { valid: true, claims: { ...payload, id: payload.sub } };
    }

    // Fallback when SUPABASE_JWT_SECRET is not configured: verify directly with Supabase Auth
    // so legacy HS256 sessions remain logged in while forged HS256 tokens are rejected.
    try {
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user?.id) {
        return { valid: false, message: 'Invalid token signature' };
      }
      const user = data.user;
      return {
        valid: true,
        claims: {
          sub: user.id,
          id: user.id,
          email: user.email,
          role: user.role,
          exp: payload.exp,
          app_metadata: user.app_metadata,
          user_metadata: user.user_metadata,
        },
      };
    } catch {
      return { valid: false, message: 'Invalid token signature' };
    }
  }

  return { valid: false, message: 'Unsupported token algorithm' };
}

export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;

    if (!token) {
      res.status(401).json({ success: false, message: 'Missing Authorization header' });
      return;
    }

    const result = await verifySupabaseJwt(token);
    if (!result.valid) {
      res.status(401).json({ success: false, message: result.message });
      return;
    }

    req.user = result.claims;
    req.token = token;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid token' });
  }
};

/**
 * Populates `req.user` when a valid, cryptographically verified Bearer token is present,
 * but allows unauthenticated callers through without returning 401.
 */
export const optionalAuth = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;

    if (token) {
      const result = await verifySupabaseJwt(token);
      if (result.valid) {
        req.user = result.claims;
        req.token = token;
      }
    }
  } catch {
    // Ignore invalid optional tokens; caller remains unauthenticated
  }

  next();
};

/**
 * Checks whether the verified JWT claims belong to an authorized SabiSweat administrator.
 * Only trusts server-controlled claims (`role === 'service_role'`, `app_metadata`, and
 * `ADMIN_EMAILS` env whitelist) — never user-modifiable `user_metadata`.
 */
export function isAdminClaims(user?: AuthClaims): boolean {
  if (!user) return false;

  if (user.role === 'service_role') return true;

  const appMeta = user.app_metadata ?? {};
  if (
    appMeta.is_admin === true ||
    appMeta.claims_admin === true ||
    String(appMeta.role ?? '').toLowerCase() === 'admin'
  ) {
    return true;
  }

  const envEmails = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (user.email && envEmails.includes(user.email.trim().toLowerCase())) {
    return true;
  }

  return false;
}

export const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required' });
    return;
  }

  if (!isAdminClaims(req.user)) {
    res.status(403).json({ success: false, message: 'Forbidden: Administrator access required' });
    return;
  }

  next();
};
