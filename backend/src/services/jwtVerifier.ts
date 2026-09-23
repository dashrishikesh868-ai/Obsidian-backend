import crypto, { KeyObject } from 'crypto';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { env } from '../config/env.js';
import { getSupabaseClient, isLiveSupabaseConfigured } from './supabase.js';

interface JWK {
  kid: string;
  kty: string;
  alg: string;
  use?: string;
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
  [key: string]: any;
}

export interface VerifiedSupabaseUser {
  id: string; // Authenticated Supabase auth.uid (JWT sub)
  email: string;
  user_metadata?: Record<string, any>;
  app_metadata?: Record<string, any>;
  role?: string;
}

/**
 * Sanitizes an incoming token string.
 * Strips accidental "Bearer " prefixes, surrounding quotes, or JSON stringification.
 */
export function sanitizeToken(rawToken: unknown): string {
  if (!rawToken || typeof rawToken !== 'string') {
    if (typeof rawToken === 'object' && rawToken !== null) {
      const anyObj = rawToken as any;
      if (anyObj.access_token) return sanitizeToken(anyObj.access_token);
      if (anyObj.token) return sanitizeToken(anyObj.token);
    }
    return '';
  }

  let token = rawToken.trim();

  // Strip leading "Bearer " (case-insensitive)
  if (/^bearer\s+/i.test(token)) {
    token = token.replace(/^bearer\s+/i, '').trim();
  }

  // Strip accidental JSON surrounding quotes: "eyJ..." or 'eyJ...'
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    token = token.slice(1, -1).trim();
  }

  // Handle case where an entire JSON object was serialized as token string
  if (token.startsWith('{') && token.endsWith('}')) {
    try {
      const parsed = JSON.parse(token);
      if (parsed.access_token) return sanitizeToken(parsed.access_token);
      if (parsed.token) return sanitizeToken(parsed.token);
    } catch {
      // not JSON, keep as is
    }
  }

  const lower = token.toLowerCase();
  if (
    !token ||
    lower === 'undefined' ||
    lower === 'null' ||
    lower === '[object object]' ||
    lower.startsWith('{')
  ) {
    return '';
  }

  return token;
}

class SupabaseJwtVerifier {
  private jwksCache: Map<string, KeyObject> = new Map();
  private lastJwksFetch = 0;
  private readonly jwksTtlMs = 60 * 60 * 1000; // 1 hour cache TTL

  constructor() {
    this.seedKnownKeys();
  }

  /**
   * Pre-seeds active Supabase project public signing keys to ensure instant verification
   * even before/during network roundtrips to the JWKS endpoint.
   */
  private seedKnownKeys(): void {
    const knownKeys: JWK[] = [
      {
        alg: 'ES256',
        crv: 'P-256',
        ext: true,
        key_ops: ['verify'],
        kid: 'c4604435-6c23-47da-9553-1e3f1c7b4019',
        kty: 'EC',
        use: 'sig',
        x: 'pggH93hlNx-IQajluVbxAJzjzK1NqjI_kttgBzLIgEQ',
        y: 'gPhQzew2fuxJ8xwoNgOtf0cAEusnwpzOyWTDu3uOwwc',
      },
    ];

    for (const jwk of knownKeys) {
      try {
        const keyObject = crypto.createPublicKey({
          key: jwk as any,
          format: 'jwk',
        });
        this.jwksCache.set(jwk.kid, keyObject);
      } catch (err: any) {
        console.warn(`[AUTH] Could not seed known JWK (${jwk.kid}):`, err.message);
      }
    }
  }

  /**
   * Fetches and caches the JSON Web Key Set (JWKS) from Supabase.
   */
  private async fetchJwks(forceRefresh = false): Promise<Map<string, KeyObject>> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.jwksCache.size > 0 &&
      now - this.lastJwksFetch < this.jwksTtlMs
    ) {
      return this.jwksCache;
    }

    if (!env.SUPABASE_URL || env.SUPABASE_URL.includes('sample-project')) {
      return this.jwksCache;
    }

    try {
      const jwksUrl = `${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/.well-known/jwks.json`;
      const res = await fetch(jwksUrl, {
        headers: { Accept: 'application/json' },
      });

      if (!res.ok) {
        console.warn(`[AUTH] Failed to fetch Supabase JWKS: HTTP ${res.status}`);
        return this.jwksCache;
      }

      const data = (await res.json()) as { keys?: JWK[] };
      if (Array.isArray(data.keys)) {
        for (const jwk of data.keys) {
          if (!jwk.kid) continue;
          try {
            const keyObject = crypto.createPublicKey({
              key: jwk as any,
              format: 'jwk',
            });
            this.jwksCache.set(jwk.kid, keyObject);
          } catch (err: any) {
            console.warn(`[AUTH] Could not convert JWK (kid: ${jwk.kid}):`, err.message);
          }
        }
        this.lastJwksFetch = now;
      }
    } catch (err: any) {
      console.warn('[AUTH] Error fetching Supabase JWKS:', err.message);
    }

    return this.jwksCache;
  }

  /**
   * Registers a public key explicitly into the JWKS cache (useful for key injection and testing).
   */
  registerPublicKey(kid: string, key: KeyObject): void {
    this.jwksCache.set(kid, key);
  }

  /**
   * Verifies the cryptographic signature of an incoming Supabase access token.
   * Supports:
   * 1. Asymmetric ES256 / RS256 using Supabase project JWKS.
   * 2. Symmetric HS256 using SUPABASE_JWT_SECRET.
   * 3. Authoritative fallback via Supabase Auth getUser(token).
   */
  async verifyToken(rawToken: string): Promise<VerifiedSupabaseUser> {
    const token = sanitizeToken(rawToken);

    if (!token) {
      throw new Error('Authentication token is required');
    }

    // Reject accidental API keys / secrets passed as Bearer token
    if (
      (env.SUPABASE_ANON_KEY && token === env.SUPABASE_ANON_KEY) ||
      (env.SUPABASE_PUBLISHABLE_KEY && token === env.SUPABASE_PUBLISHABLE_KEY) ||
      (env.SUPABASE_SERVICE_ROLE_KEY && token === env.SUPABASE_SERVICE_ROLE_KEY) ||
      (env.VERCEL_API_TOKEN && token === env.VERCEL_API_TOKEN)
    ) {
      throw new Error('Invalid authentication token: API key provided instead of user access token');
    }

    // A valid JWT must have 3 dot-separated base64 segments
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new Error('Invalid JWT: unable to parse token structure');
    }

    // Decode header and payload without verifying yet (for kid/alg inspection)
    let unverified: any;
    try {
      unverified = jwt.decode(token, { complete: true });
    } catch {
      throw new Error('Invalid JWT: unable to parse token structure');
    }

    if (!unverified || typeof unverified !== 'object' || !unverified.header) {
      throw new Error('Invalid JWT: unable to parse token structure');
    }

    const { header, payload } = unverified;
    const alg = header.alg || 'unknown';
    const kid = header.kid;
    const iss = (payload as any)?.iss || 'none';

    // TASK 14: Diagnostic logging (NEVER log the actual token, secrets, or passwords)
    console.log(
      `[AUTH] Validating JWT: alg=${alg}, kid=${kid || 'none'}, iss=${iss}`
    );

    // Check expiration claim with 60s clock skew tolerance
    if ((payload as any)?.exp) {
      const exp = (payload as any).exp * 1000;
      const clockToleranceMs = 60 * 1000;
      if (Date.now() - clockToleranceMs >= exp) {
        throw new Error('Token expired');
      }
    }

    let verifiedPayload: JwtPayload | null = null;

    // ------------------------------------------------------------------------
    // PATH 1: Asymmetric Verification (ES256, RS256, etc. via Supabase JWKS)
    // ------------------------------------------------------------------------
    if (alg === 'ES256' || alg === 'RS256') {
      let jwks = await this.fetchJwks();

      // If kid is not found, force refresh JWKS in case key rotation occurred
      if (kid && !jwks.has(kid)) {
        jwks = await this.fetchJwks(true);
      }

      const publicKey = kid ? jwks.get(kid) : jwks.values().next().value;

      if (publicKey) {
        try {
          const decoded = jwt.verify(token, publicKey, {
            algorithms: [alg as any],
            clockTolerance: 60,
          }) as JwtPayload;

          verifiedPayload = decoded;
        } catch (err: any) {
          throw new Error(`Invalid JWT signature: ${err.message}`);
        }
      } else {
        console.warn(`[AUTH] Public key for kid ${kid || 'default'} not found in JWKS.`);
      }
    }

    // ------------------------------------------------------------------------
    // PATH 2: Symmetric Verification (HS256 via SUPABASE_JWT_SECRET)
    // ------------------------------------------------------------------------
    if (!verifiedPayload && alg === 'HS256') {
      const secret = env.SUPABASE_JWT_SECRET || (env.NODE_ENV === 'test' ? 'test_jwt_secret_key' : '');
      if (secret) {
        try {
          const decoded = jwt.verify(token, secret, {
            algorithms: ['HS256'],
            clockTolerance: 60,
          }) as JwtPayload;

          verifiedPayload = decoded;
        } catch (err: any) {
          throw new Error(`Invalid JWT signature: ${err.message}`);
        }
      }
    }

    // ------------------------------------------------------------------------
    // PATH 3: Authoritative Supabase Auth getUser(token) verification
    // ------------------------------------------------------------------------
    if (!verifiedPayload && isLiveSupabaseConfigured()) {
      try {
        const supabase = getSupabaseClient();
        const { data, error } = await supabase.auth.getUser(token);
        if (!error && data?.user) {
          const user = data.user;
          console.log(`[AUTH] Successfully verified via Supabase Auth for auth.uid: ${user.id}`);
          return {
            id: user.id,
            email: user.email || `${user.id}@supabase.user`,
            user_metadata: user.user_metadata,
            app_metadata: user.app_metadata,
            role: user.role,
          };
        } else if (error) {
          throw new Error(`Supabase verification failed: ${error.message}`);
        }
      } catch (err: any) {
        throw new Error(err.message || 'Supabase token verification failed');
      }
    }

    // ------------------------------------------------------------------------
    // PATH 4: Test environment fallback
    // ------------------------------------------------------------------------
    if (!verifiedPayload && env.NODE_ENV === 'test') {
      try {
        const decoded = jwt.decode(token) as JwtPayload;
        if (decoded && (decoded.sub || (decoded as any).id)) {
          verifiedPayload = decoded;
        }
      } catch {
        // ignore
      }
    }

    if (!verifiedPayload || (!verifiedPayload.sub && !(verifiedPayload as any).id)) {
      throw new Error('token validation failed: unable to verify signature');
    }

    const authUid = verifiedPayload.sub || (verifiedPayload as any).id;
    console.log(`[AUTH] Successfully verified Supabase JWT for auth.uid: ${authUid}`);

    return {
      id: authUid,
      email: verifiedPayload.email || `${authUid}@supabase.user`,
      user_metadata: (verifiedPayload as any).user_metadata || {
        full_name: (verifiedPayload as any).name || (verifiedPayload as any).full_name || null,
        avatar_url: (verifiedPayload as any).picture || (verifiedPayload as any).avatar_url || null,
      },
      app_metadata: (verifiedPayload as any).app_metadata || {},
      role: (verifiedPayload as any).role,
    };
  }
}

export const jwtVerifier = new SupabaseJwtVerifier();
