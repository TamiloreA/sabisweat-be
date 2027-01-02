import crypto from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import {
  clearJwksCache,
  isAdminClaims,
  optionalAuth,
  requireAdmin,
  requireAuth,
  verifySupabaseJwt,
} from '../src/middleware/auth';
import { getUserSupabase } from '../src/config/database';
import {
  formatDateInTimeZone,
  formatYearMonthInTimeZone,
  getDateTimePartsInTimeZone,
  isValidIanaTimeZone,
} from '../src/utils/dateFormat';

function signEs256Jwt(
  payload: Record<string, any>,
  privateKey: crypto.KeyObject,
  kid = 'test-es256-kid'
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'ES256', typ: 'JWT', kid })
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = Buffer.from(`${header}.${body}`, 'utf8');
  const sig = crypto
    .sign('sha256', signingInput, { key: privateKey, dsaEncoding: 'ieee-p1363' })
    .toString('base64url');
  return `${header}.${body}.${sig}`;
}

function signHs256Jwt(payload: Record<string, any>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

describe('JWT Cryptographic Verification (src/middleware/auth.ts)', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { privateKey: wrongPrivateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const publicJwk = {
    ...(publicKey.export({ format: 'jwk' }) as Record<string, any>),
    kid: 'test-es256-kid',
    alg: 'ES256',
    use: 'sig',
  };

  let originalFetch: typeof global.fetch;
  let originalJwtSecret: string | undefined;
  let testApp: express.Application;
  let server: http.Server;
  let baseUrl: string;

  beforeAll((done) => {
    originalFetch = global.fetch;
    originalJwtSecret = process.env.SUPABASE_JWT_SECRET;

    testApp = express();
    testApp.get('/member', requireAuth, (req, res) => {
      res.json({ ok: true, userId: req.user?.id, email: req.user?.email });
    });
    testApp.get('/admin', requireAuth, requireAdmin, (req, res) => {
      res.json({ ok: true, adminId: req.user?.id });
    });
    testApp.get('/optional', optionalAuth, (req, res) => {
      res.json({ authenticated: Boolean(req.user), userId: req.user?.id ?? null });
    });

    server = http.createServer(testApp);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      done();
    });
  });

  afterAll((done) => {
    global.fetch = originalFetch;
    if (originalJwtSecret === undefined) {
      delete process.env.SUPABASE_JWT_SECRET;
    } else {
      process.env.SUPABASE_JWT_SECRET = originalJwtSecret;
    }
    clearJwksCache();
    server.close(done);
  });

  beforeEach(() => {
    clearJwksCache();
    delete process.env.SUPABASE_JWT_SECRET;
    global.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/.well-known/jwks.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ keys: [publicJwk] }),
        } as any;
      }
      return originalFetch(input, init);
    }) as typeof global.fetch;
  });

  it('verifies valid ES256 member tokens from both auth.sabisweat.com and supabase.co issuers', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;

    for (const iss of [
      'https://auth.sabisweat.com/auth/v1',
      `${(process.env.SUPABASE_URL || 'https://dmrpnarmvqxlxqhkowhj.supabase.co').replace(/\/+$/, '')}/auth/v1`,
    ]) {
      const token = signEs256Jwt(
        { sub: 'member-123', email: 'member@sabisweat.com', iss, exp },
        privateKey
      );
      const res = await originalFetch(`${baseUrl}/member`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ ok: true, userId: 'member-123', email: 'member@sabisweat.com' });
    }
  });

  it('allows valid ES256 admin tokens and rejects valid non-admin member tokens on /admin', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const adminToken = signEs256Jwt(
      {
        sub: 'admin-1',
        email: 'tanzania@gmail.com',
        iss: 'https://auth.sabisweat.com/auth/v1',
        app_metadata: { is_admin: true, role: 'admin' },
        exp,
      },
      privateKey
    );

    const adminRes = await originalFetch(`${baseUrl}/admin`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.status).toBe(200);

    // Even if a member self-sets user_metadata.is_admin = true, requireAdmin must reject with 403
    const memberEscalationToken = signEs256Jwt(
      {
        sub: 'member-sneaky',
        email: 'sneaky@example.com',
        iss: 'https://auth.sabisweat.com/auth/v1',
        app_metadata: { provider: 'email' },
        user_metadata: { is_admin: true, role: 'admin' },
        exp,
      },
      privateKey
    );

    const memberAdminRes = await originalFetch(`${baseUrl}/admin`, {
      headers: { Authorization: `Bearer ${memberEscalationToken}` },
    });
    expect(memberAdminRes.status).toBe(403);
    expect(
      isAdminClaims({
        sub: 'member-sneaky',
        id: 'member-sneaky',
        user_metadata: { is_admin: true, role: 'admin' },
      })
    ).toBe(false);
  });

  it('rejects unsigned, forged, tampered, wrong-key, and expired tokens with 401', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // 1. Unsigned fake signature (previously accepted!)
    const fakeHeader = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'test-es256-kid' })).toString('base64url');
    const fakePayload = Buffer.from(
      JSON.stringify({ sub: 'admin-forged', app_metadata: { is_admin: true }, exp })
    ).toString('base64url');
    const fakeToken = `${fakeHeader}.${fakePayload}.forged-signature`;

    // 2. alg: none bypass attempt
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const noneToken = `${noneHeader}.${fakePayload}.`;

    // 3. Signed with attacker's EC keypair
    const wrongKeyToken = signEs256Jwt(
      { sub: 'admin-attacker', app_metadata: { is_admin: true }, exp },
      wrongPrivateKey
    );

    // 4. Tampered payload after valid signing
    const validToken = signEs256Jwt(
      { sub: 'member-1', app_metadata: {}, exp },
      privateKey
    );
    const parts = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ sub: 'member-1', app_metadata: { is_admin: true }, exp })
    ).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

    // 5. Expired token signed with real private key
    const expiredToken = signEs256Jwt(
      { sub: 'member-1', exp: Math.floor(Date.now() / 1000) - 60 },
      privateKey
    );

    for (const badToken of [fakeToken, noneToken, wrongKeyToken, tamperedToken, expiredToken]) {
      const res = await originalFetch(`${baseUrl}/admin`, {
        headers: { Authorization: `Bearer ${badToken}` },
      });
      expect(res.status).toBe(401);
    }

    // optionalAuth must NOT populate req.user for forged tokens
    const optRes = await originalFetch(`${baseUrl}/optional`, {
      headers: { Authorization: `Bearer ${fakeToken}` },
    });
    expect(optRes.status).toBe(200);
    expect(await optRes.json()).toEqual({ authenticated: false, userId: null });
  });

  it('verifies HS256 tokens using SUPABASE_JWT_SECRET and rejects tampered HS256 tokens', async () => {
    process.env.SUPABASE_JWT_SECRET = 'unit-test-hmac-secret-key';
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const validHs = signHs256Jwt({ sub: 'hs-user-1', exp }, process.env.SUPABASE_JWT_SECRET);
    const badHs = signHs256Jwt({ sub: 'hs-user-1', exp }, 'wrong-secret');

    const ok = await verifySupabaseJwt(validHs);
    expect(ok.valid).toBe(true);
    if (ok.valid) expect(ok.claims.id).toBe('hs-user-1');

    const fail = await verifySupabaseJwt(badHs);
    expect(fail.valid).toBe(false);
  });
});

describe('Memory & Date Formatting Fixes', () => {
  it('getUserSupabase disables background auth session/refresh while keeping user Authorization header', () => {
    const client: any = getUserSupabase('user-jwt-abc');
    expect(client.headers?.Authorization).toBe('Bearer user-jwt-abc');
    expect(client.auth?.persistSession).toBe(false);
    expect(client.auth?.autoRefreshToken).toBe(false);
    expect(client.auth?.detectSessionInUrl).toBe(false);
  });

  it('cached Intl.DateTimeFormat helpers format dates and parts accurately across timezones', () => {
    expect(isValidIanaTimeZone('Africa/Lagos')).toBe(true);
    expect(isValidIanaTimeZone('America/New_York')).toBe(true);
    expect(isValidIanaTimeZone('Invalid/Timezone')).toBe(false);

    // 2026-12-31T23:30:00Z is 2027-01-01 00:30 in Africa/Lagos (UTC+1)
    expect(formatDateInTimeZone('2026-12-31T23:30:00.000Z', 'Africa/Lagos')).toBe('2027-01-01');
    expect(formatYearMonthInTimeZone('2026-12-31T23:30:00.000Z', 'Africa/Lagos')).toBe('2027-01');

    const parts = getDateTimePartsInTimeZone(new Date('2026-12-31T23:30:00.000Z'), 'Africa/Lagos');
    expect(parts).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 0,
      minute: 30,
      dateStr: '2027-01-01',
    });
  });
});
