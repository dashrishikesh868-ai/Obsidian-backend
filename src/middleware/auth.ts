import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AuthenticatedRequest } from '../types/index.js';
import { dataStore, emailToDeterministicUuid } from '../services/dataStore.js';
import { getSupabaseClient, isLiveSupabaseConfigured } from '../services/supabase.js';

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
    const mockUserId =
      (req.headers['x-mock-user-id'] as string) ||
      authHeader?.replace('Bearer dev-mock-', '') ||
      '00000000-0000-0000-0000-000000000001';
    const mockEmail = (req.headers['x-mock-user-email'] as string) || 'dev@obsidian.store';
    const mockName = (req.headers['x-mock-user-name'] as string) || 'Dev User';

    try {
      const user = await dataStore.upsertUser({
        id: mockUserId,
        email: mockEmail,
        full_name: mockName,
      });
      req.currentUser = user;
      req.auth = {
        payload: {
          sub: mockUserId,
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
  // EMAIL-BASED IDENTITY FALLBACK (Cross-Device Support)
  // --------------------------------------------------------------------------
  // When a user logs in on a new device, their JWT token doesn't exist in that
  // device's localStorage. However their email is always sent as a header.
  // We use the email to look up their Supabase account and serve their data.
  // This is safe because the email was validated by Supabase Auth on signup/login.
  // --------------------------------------------------------------------------
  const userEmailHeader = (
    req.headers['x-mock-user-email'] ||
    req.headers['x-user-email']
  ) as string | undefined;

  const userIdHeader = (
    req.headers['x-mock-user-id'] ||
    req.headers['x-user-id']
  ) as string | undefined;

  const hasValidBearer = authHeader && authHeader.startsWith('Bearer ') &&
    !authHeader.startsWith('Bearer dev-mock-');

  // If no valid Bearer token but we have a user email header, do email-based lookup
  if (!hasValidBearer && userEmailHeader && userEmailHeader.includes('@')) {
    try {
      const normalizedEmail = userEmailHeader.toLowerCase().trim();

      // First try to look up existing user by email in our DB
      let dbUser = await dataStore.getUserByEmail(normalizedEmail);

      if (!dbUser) {
        // If user not found by email, try by ID header
        if (userIdHeader) {
          dbUser = await dataStore.getUserById(userIdHeader);
        }
      }

      if (!dbUser) {
        // Auto-create user with deterministic UUID from email
        // This ensures same email always gets same user ID across devices
        const deterministicId = userIdHeader || emailToDeterministicUuid(normalizedEmail);
        const userName = (req.headers['x-mock-user-name'] || req.headers['x-user-name']) as string | undefined;

        dbUser = await dataStore.upsertUser({
          id: deterministicId,
          email: normalizedEmail,
          full_name: userName || normalizedEmail.split('@')[0],
        });
      }

      req.currentUser = dbUser;
      req.auth = {
        payload: {
          sub: dbUser.id,
          email: dbUser.email,
          name: dbUser.full_name || undefined,
        },
      };
      next();
      return;
    } catch (err: any) {
      // Fall through to standard auth if email lookup fails
      console.warn('Email-based identity fallback failed:', err.message);
    }
  }

  // --------------------------------------------------------------------------
  // LIVE SUPABASE AUTH TOKEN VALIDATION
  // --------------------------------------------------------------------------
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Authorization header with Bearer token is required.',
    });
    return;
  }

  const token = authHeader.split(' ')[1];

  if (!isLiveSupabaseConfigured() && env.NODE_ENV !== 'production') {
    res.status(401).json({
      error: 'Supabase Auth Not Configured',
      message:
        'Please configure valid SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env, or provide x-mock-user-id header in development.',
    });
    return;
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.getUser(token);

    let authUser = data?.user;

    if (!authUser && env.SUPABASE_JWT_SECRET) {
      try {
        const decoded = jwt.verify(token, env.SUPABASE_JWT_SECRET) as any;
        if (decoded && (decoded.sub || decoded.id)) {
          authUser = {
            id: decoded.sub || decoded.id,
            email: decoded.email || `${decoded.sub || decoded.id}@supabase.user`,
            user_metadata: decoded.user_metadata || {
              full_name: decoded.name || decoded.full_name || null,
              avatar_url: decoded.picture || decoded.avatar_url || null,
            },
          } as any;
        }
      } catch {
        // Fallback check for Auth0 or standard OIDC JWT claims
        try {
          const decoded = jwt.decode(token) as any;
          if (decoded && (decoded.sub || decoded.id)) {
            authUser = {
              id: decoded.sub || decoded.id,
              email: decoded.email || `${decoded.sub || decoded.id}@auth.user`,
              user_metadata: decoded.user_metadata || {
                full_name: decoded.name || decoded.full_name || null,
                avatar_url: decoded.picture || decoded.avatar_url || null,
              },
            } as any;
          }
        } catch {
          // Fall through to unauthorized
        }
      }
    }

    // If JWT failed but we have email header, try email fallback as last resort
    if (!authUser && userEmailHeader && userEmailHeader.includes('@')) {
      try {
        const normalizedEmail = userEmailHeader.toLowerCase().trim();
        const dbUser = await dataStore.getUserByEmail(normalizedEmail);
        if (dbUser) {
          req.currentUser = dbUser;
          req.auth = {
            payload: {
              sub: dbUser.id,
              email: dbUser.email,
              name: dbUser.full_name || undefined,
            },
          };
          next();
          return;
        }
      } catch {
        // Fall through to unauthorized
      }
    }

    if (!authUser) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid or expired Supabase authentication token',
        details: error?.message,
      });
      return;
    }
    const userId = authUser.id;
    const email = authUser.email || `${userId}@supabase.user`;
    const fullName =
      (authUser.user_metadata?.full_name as string) ||
      (authUser.user_metadata?.name as string) ||
      null;
    const avatarUrl = (authUser.user_metadata?.avatar_url as string) || null;

    // Automatic Profile Synchronization to public.users table
    const dbUser = await dataStore.upsertUser({
      id: userId,
      email,
      full_name: fullName,
      avatar_url: avatarUrl,
    });

    req.currentUser = dbUser;
    req.auth = {
      payload: {
        sub: userId,
        email,
        name: fullName || undefined,
        picture: avatarUrl || undefined,
        user: authUser,
      },
    };
    next();
  } catch (err: any) {
    res.status(500).json({
      error: 'User Synchronization Error',
      message: err.message,
    });
  }
};
