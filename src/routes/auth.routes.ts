import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { AuthenticatedRequest } from '../types/index.js';

const router = Router();

/**
 * POST /api/auth/sync
 * Resolves Supabase Auth user to database user profile
 */
router.post('/sync', requireAuth, (req: AuthenticatedRequest, res) => {
  res.status(200).json({
    message: 'User synchronized successfully',
    user: req.currentUser,
  });
});

export default router;
