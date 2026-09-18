import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import jwksRsa from 'jwks-rsa';
import { env } from '../config/env.js';
import { AuthenticatedRequest } from '../types/index.js';
import { dataStore } from '../services/dataStore.js';

// Setup JWKS client for Auth0 RS256 token verification
const jwksClient = jwksRsa({
  jwksUri: `https://${env.AUTH0_DOMAIN}/.well-known/jwks.json`,
  cache: true,
  rateLimit: true,
  jwksRequestsPerMinute: 10,
});

function getKey(header: jwt.JwtHeader, callback: jwt.SigningKeyCallback) {
  if (!header.kid) {
    callback(new Error('JWT kid header missing'));
    return;
  }
  jwksClient.getSigningKey(header.kid, (err, key) => {
    if (err) {
      callback(err);
      return;
    }
    const signingKey = key?.getPublicKey();
    callback(null, signingKey);
  });
}

export const requireAuth = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  // --------------------------------------------------------------------------
  // DEV / TEST MOCK AUTHENTICATION SUPPORT
  // --------------------------------------------------------------------------
  if (
    env.NODE_ENV !== 'production' &&
    (req.headers['x-mock-user-id'] ||
      (authHeader && authHeader.startsWith('Bearer dev-mock-')))
  ) {
    const mockSub =
      (req.headers['x-mock-user-id'] as string) ||
      authHeader?.replace('Bearer dev-mock-', '') ||
      'auth0|dev-test-user-123';
    const mockEmail = (req.headers['x-mock-user-email'] as string) || 'dev@obsidian.store';
    const mockName = (req.headers['x-mock-user-name'] as string) || 'Dev User';

    try {
      const user = await dataStore.upsertUser({
        auth0_sub: mockSub,
        email: mockEmail,
        full_name: mockName,
      });
      req.currentUser = user;
      req.auth = {
        payload: {
          sub: mockSub,
          email: mockEmail,
          name: mockName,
        },
      };
      next();
      return;
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to synchronize mock user', message: err.message });
      return;
    }
  }

  // --------------------------------------------------------------------------
  // LIVE AUTH0 JWT VALIDATION
  // --------------------------------------------------------------------------
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Authorization header with Bearer token is required.',
    });
    return;
  }

  const token = authHeader.split(' ')[1];

  // If Auth0 domain is sample, provide friendly error message in non-prod
  if (env.AUTH0_DOMAIN.includes('sample.auth0.com') && env.NODE_ENV !== 'production') {
    res.status(401).json({
      error: 'Auth0 Not Configured',
      message:
        'Please configure valid AUTH0_DOMAIN and AUTH0_AUDIENCE in .env, or provide x-mock-user-id header in development.',
    });
    return;
  }

  jwt.verify(
    token,
    getKey,
    {
      audience: env.AUTH0_AUDIENCE,
      issuer: `https://${env.AUTH0_DOMAIN}/`,
      algorithms: ['RS256'],
    },
    async (err, decoded) => {
      if (err || !decoded || typeof decoded !== 'object') {
        res.status(401).json({
          error: 'Unauthorized',
          message: 'Invalid or expired token',
          details: err?.message,
        });
        return;
      }

      const payload = decoded as Record<string, any>;
      const sub = payload.sub;

      if (!sub) {
        res.status(401).json({ error: 'Unauthorized', message: 'Token missing sub claim' });
        return;
      }

      const email =
        payload.email ||
        payload['https://obsidian-store.com/email'] ||
        `${sub.replace(/[^a-zA-Z0-9]/g, '_')}@auth0.user`;
      const fullName = payload.name || payload['https://obsidian-store.com/name'] || null;
      const avatarUrl = payload.picture || null;

      try {
        // Step 1 & 2: Automatic Profile Synchronization
        const user = await dataStore.upsertUser({
          auth0_sub: sub,
          email,
          full_name: fullName,
          avatar_url: avatarUrl,
        });

        req.currentUser = user;
        req.auth = { payload: { sub, email, name: fullName, picture: avatarUrl, ...payload } };
        next();
      } catch (upsertErr: any) {
        res.status(500).json({
          error: 'User Synchronization Error',
          message: upsertErr.message,
        });
      }
    }
  );
};
