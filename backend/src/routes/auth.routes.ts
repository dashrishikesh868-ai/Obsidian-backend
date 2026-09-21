import { Router, Request, Response } from 'express';
import { z } from 'zod';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validate.js';
import { AuthenticatedRequest } from '../types/index.js';
import { getSupabaseClient, isLiveSupabaseConfigured } from '../services/supabase.js';
import { dataStore } from '../services/dataStore.js';

const router = Router();

const signupSchema = z.object({
  email: z.string().email('Valid email address is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  full_name: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email('Valid email address is required'),
  password: z.string().min(1, 'Password is required'),
});

/**
 * POST /api/auth/signup
 * Register new user with Supabase Auth
 */
router.post(
  '/signup',
  validateRequest({ body: signupSchema }),
  async (req: Request, res: Response): Promise<void> => {
    const { email, password, full_name } = req.body;

    if (!isLiveSupabaseConfigured()) {
      // Test / offline simulation: Create valid JWT session
      const mockId = randomUUID();
      const mockName = full_name || email.split('@')[0];
      const user = await dataStore.upsertUser({
        id: mockId,
        email,
        full_name: mockName,
      });

      const secret = env.SUPABASE_JWT_SECRET || 'test_jwt_secret_key';
      const token = jwt.sign(
        {
          sub: mockId,
          email,
          user_metadata: { full_name: mockName },
        },
        secret,
        { expiresIn: '7d' }
      );

      res.status(201).json({
        message: 'Registration successful',
        user,
        token,
        session: {
          access_token: token,
          token_type: 'bearer',
          user,
        },
      });
      return;
    }

    try {
      const supabase = getSupabaseClient();
      const displayName = full_name?.trim() || email.split('@')[0];

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: displayName,
            name: displayName,
          },
        },
      });

      if (error) {
        res.status(400).json({
          error: 'Registration Failed',
          message: error.message,
        });
        return;
      }

      const authUser = data.user;
      if (!authUser) {
        res.status(400).json({
          error: 'Registration Failed',
          message: 'Unable to create user account.',
        });
        return;
      }

      // Synchronize profile into database
      const dbUser = await dataStore.upsertUser({
        id: authUser.id,
        email: authUser.email || email,
        full_name: displayName,
      });

      let session = data.session;
      if (!session) {
        const loginRes = await supabase.auth.signInWithPassword({ email, password });
        if (loginRes.data?.session) {
          session = loginRes.data.session;
        }
      }

      res.status(201).json({
        message: 'Registration successful',
        user: dbUser,
        token: session?.access_token || null,
        session: session || null,
      });
    } catch (err: any) {
      res.status(500).json({
        error: 'Registration Error',
        message: err.message || 'An unexpected error occurred during signup.',
      });
    }
  }
);

/**
 * POST /api/auth/login
 * Authenticate user with Supabase Auth
 */
router.post(
  '/login',
  validateRequest({ body: loginSchema }),
  async (req: Request, res: Response): Promise<void> => {
    const { email, password } = req.body;

    if (!isLiveSupabaseConfigured()) {
      // Test / offline simulation: look up existing user or create
      const existingUser = await dataStore.getUserByEmail(email);
      const mockId = existingUser?.id || randomUUID();
      const mockName = existingUser?.full_name || email.split('@')[0];
      const user = await dataStore.upsertUser({
        id: mockId,
        email,
        full_name: mockName,
      });

      const secret = env.SUPABASE_JWT_SECRET || 'test_jwt_secret_key';
      const token = jwt.sign(
        {
          sub: mockId,
          email,
          user_metadata: { full_name: mockName },
        },
        secret,
        { expiresIn: '7d' }
      );

      res.status(200).json({
        message: 'Login successful',
        user,
        token,
        session: {
          access_token: token,
          token_type: 'bearer',
          user,
        },
      });
      return;
    }

    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error || !data.user || !data.session) {
        res.status(401).json({
          error: 'Authentication Failed',
          message: error?.message || 'Invalid email or password.',
        });
        return;
      }

      const authUser = data.user;
      const fullName =
        (authUser.user_metadata?.full_name as string) ||
        (authUser.user_metadata?.name as string) ||
        authUser.email?.split('@')[0] ||
        'Obsidian User';

      const dbUser = await dataStore.upsertUser({
        id: authUser.id,
        email: authUser.email || email,
        full_name: fullName,
        avatar_url: authUser.user_metadata?.avatar_url || null,
      });

      res.status(200).json({
        message: 'Login successful',
        user: dbUser,
        token: data.session.access_token,
        session: data.session,
      });
    } catch (err: any) {
      res.status(500).json({
        error: 'Login Error',
        message: err.message || 'An unexpected error occurred during login.',
      });
    }
  }
);

/**
 * GET /api/auth/me
 * Get current authenticated user profile
 */
router.get('/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(200).json({
    user: req.currentUser,
  });
});

/**
 * POST /api/auth/sync
 * Resolves Supabase Auth user to database user profile
 */
router.post('/sync', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.status(200).json({
    message: 'User synchronized successfully',
    user: req.currentUser,
  });
});

const updatePasswordSchema = z.object({
  password: z.string().min(6, 'Password must be at least 6 characters long'),
});

/**
 * POST /api/auth/update-password
 * Updates the password for the authenticated user
 */
router.post(
  '/update-password',
  requireAuth,
  validateRequest({ body: updatePasswordSchema }),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const { password } = req.body;

    if (!isLiveSupabaseConfigured()) {
      res.status(200).json({
        success: true,
        message: 'Password updated successfully (offline / development mode)',
      });
      return;
    }

    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.updateUser({
        password,
      });

      if (error) {
        res.status(400).json({
          error: 'Password Update Failed',
          message: error.message,
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: 'Password updated successfully',
      });
    } catch (err: any) {
      res.status(500).json({
        error: 'Password Update Error',
        message: err.message || 'An unexpected error occurred while updating password.',
      });
    }
  }
);

export default router;
