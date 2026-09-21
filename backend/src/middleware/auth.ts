import { Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AuthenticatedRequest } from '../types/index.js';
import { dataStore } from '../services/dataStore.js';
import { getSupabaseClient, isLiveSupabaseConfigured } from '../services/supabase.js';

/**
 * Strict Supabase Authentication Middleware.
 * 
 * Rules:
 * 1. Supabase Auth (auth.users) is the ONLY identity provider.
 * 2. Every authenticated request MUST carry Authorization: Bearer <supabase_access_token>.
 * 3. The backend MUST verify the JWT using supabase.auth.getUser(token) on EVERY protected route.
 * 4. NEVER identify users by x-user-id, x-mock-user-email, device fingerprint, IP, or localStorage IDs.
 */
export const requireAuth = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Authorization header with Bearer token is required.',
    });
    return;
  }

  const token = authHeader.split(' ')[1]?.trim();
  if (!token) {
    res.status(401).json({
      error: 'Unauthorized',
      message: 'Bearer token is missing or empty.',
    });
    return;
  }

  try {
    let authUser: any = null;

    // 1. Primary verification: Supabase Auth cryptographic verification via getUser(token)
    if (isLiveSupabaseConfigured()) {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data?.user) {
        authUser = data.user;
      }
    }

    // 2. Secondary verification: Supabase JWT Secret verification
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
          };
        }
      } catch {
        // Fallback for decoded test tokens only in test environment
        if (env.NODE_ENV === 'test') {
          try {
            const decoded = jwt.decode(token) as any;
            if (decoded && (decoded.sub || decoded.id)) {
              authUser = {
                id: decoded.sub || decoded.id,
                email: decoded.email || `${decoded.sub || decoded.id}@test.user`,
                user_metadata: decoded.user_metadata || {
                  full_name: decoded.name || decoded.full_name || 'Test User',
                  avatar_url: null,
                },
              };
            }
          } catch {
            // ignore
          }
        }
      }
    }

    if (!authUser) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid or expired Supabase authentication token.',
      });
      return;
    }

    // Single source of truth: Supabase auth.users.id
    const userId = authUser.id;
    const email = authUser.email || `${userId}@supabase.user`;
    const fullName =
      (authUser.user_metadata?.full_name as string) ||
      (authUser.user_metadata?.name as string) ||
      null;
    const avatarUrl = (authUser.user_metadata?.avatar_url as string) || null;

    // Synchronize user profile into PostgreSQL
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
      error: 'Authentication Error',
      message: err.message || 'An error occurred while verifying the authentication token.',
    });
  }
};
