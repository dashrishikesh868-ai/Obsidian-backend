import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoreOwnership } from '../middleware/storeOwnership.js';
import { deployRateLimiter } from '../middleware/rateLimiter.js';
import { AuthenticatedRequest } from '../types/index.js';
import { dataStore } from '../services/dataStore.js';
import { generatorService } from '../services/generatorService.js';
import { vercelService } from '../services/vercelService.js';

const router = Router({ mergeParams: true });

/**
 * POST /api/stores/:id/deploy
 * Compiles storefront & deploys to Vercel
 */
router.post(
  '/',
  requireAuth,
  verifyStoreOwnership,
  deployRateLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const store = req.validatedStore!;
      const products = await dataStore.getProductsByStoreId(store.id);

      // Compile storefront in-memory
      const generatedFiles = generatorService.compileStorefront(store, products);

      // Deploy through Vercel REST API orchestration
      const result = await vercelService.deployStore(store, generatedFiles);

      // Save deployment record in database
      const deploymentRecord = await dataStore.createDeployment({
        store_id: store.id,
        vercel_deployment_id: result.deploymentId,
        deployment_url: result.url,
        status: result.status,
      });

      // Update store live_url and vercel_project_id
      const updatedStore = await dataStore.updateStore(store.id, {
        live_url: result.url,
        vercel_project_id: result.projectId || store.vercel_project_id,
      });

      res.status(200).json({
        message: 'Store deployed successfully',
        liveUrl: result.url,
        deploymentId: result.deploymentId,
        status: result.status,
        deployment: deploymentRecord,
        store: updatedStore,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/stores/:id/deployment-status
 * Checks deployment progress and history
 */
router.get(
  '/',
  requireAuth,
  verifyStoreOwnership,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const store = req.validatedStore!;
      const latest = await dataStore.getLatestDeployment(store.id);

      if (!latest) {
        res.status(200).json({
          status: 'NOT_DEPLOYED',
          message: 'No deployments found for this store',
          liveUrl: store.live_url || null,
        });
        return;
      }

      // Check current status if still marked as building
      let currentStatus = latest.status;
      if (latest.status === 'BUILDING') {
        try {
          const liveCheck = await vercelService.getDeploymentStatus(latest.vercel_deployment_id);
          currentStatus = liveCheck.status;
        } catch {
          // Keep current status if check fails
        }
      }

      res.status(200).json({
        deploymentId: latest.vercel_deployment_id,
        status: currentStatus,
        deploymentUrl: latest.deployment_url,
        liveUrl: store.live_url,
        createdAt: latest.created_at,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
