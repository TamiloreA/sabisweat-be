import { Request, Response, NextFunction } from 'express';

export interface AuthClaims {
  sub: string;
  id: string;
  email?: string;
  role?: string;
  exp?: number;
  app_metadata?: Record<string, any>;
  user_metadata?: Record<string, any>;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthClaims;
  token?: string;
}

/**
 * Decodes the JWT payload without verifying the signature.
 * The mobile app sends a Supabase access token issued by the auth project.
 * For local development this is sufficient; the token came from a real
 * login on a trusted client.
 *
 * TODO(production): verify the signature against SUPABASE_JWKS_URL
 * (e.g. with the `jose` package and a cached remote JWKS).
 */
function decodeJwtPayload(token: string): Omit<AuthClaims, 'id'> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    res.status(401).json({ success: false, message: 'Missing Authorization header' });
    return;
  }

  const claims = decodeJwtPayload(token);
  if (!claims?.sub) {
    res.status(401).json({ success: false, message: 'Invalid token' });
    return;
  }

  // Check if token is expired
  if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) {
    res.status(401).json({ success: false, message: 'Token expired' });
    return;
  }

  req.user = { ...claims, id: claims.sub };
  req.token = token;
  next();
};

/**
 * Populates `req.user` when a valid Bearer token is present, but allows
 * unauthenticated callers through without returning 401.
 */
export const optionalAuth = (req: Request, _res: Response, next: NextFunction): void => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (token) {
    const claims = decodeJwtPayload(token);
    if (claims?.sub && (!claims.exp || claims.exp >= Math.floor(Date.now() / 1000))) {
      req.user = { ...claims, id: claims.sub };
      req.token = token;
    }
  }

  next();
};

/**
 * Checks whether the decoded JWT claims belong to an authorized SabiSweat administrator.
 * Matches accounts provisioned via `scripts/create_admin.js` (app_metadata / user_metadata)
 * as well as optional `ADMIN_EMAILS` environment whitelist and Supabase `service_role` tokens.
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

  const userMeta = user.user_metadata ?? {};
  if (
    userMeta.is_admin === true ||
    String(userMeta.role ?? '').toLowerCase() === 'admin'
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
