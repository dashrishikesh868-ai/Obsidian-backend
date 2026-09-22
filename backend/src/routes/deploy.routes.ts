import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoreOwnership } from '../middleware/storeOwnership.js';
import { deployRateLimiter } from '../middleware/rateLimiter.js';
import { AuthenticatedRequest } from '../types/index.js';
import { dataStore } from '../services/dataStore.js';
import { generatorService } from '../services/generatorService.js';
import { vercelService } from '../services/vercelService.js';

export const deployRoutes = Router({ mergeParams: true });
export const deploymentStatusRoutes = Router({ mergeParams: true });

/**
 * POST /api/stores/:id/deploy
 * Compiles storefront & deploys to Vercel via backend REST API orchestration.
 * Automatically reuses existing Vercel project ID and polls for readiness.
 */
deployRoutes.post(
  '/',
  requireAuth,
  verifyStoreOwnership,
  deployRateLimiter,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const store = req.validatedStore!;
      const products = await dataStore.getProductsByStoreId(store.id);

      // 1. Compile actual storefront files in-memory
      const generatedFiles = generatorService.compileStorefront(store, products);

      // 2. Deploy through Vercel REST API orchestration (reuses store.vercel_project_id)
      const result = await vercelService.deployStore(store, generatedFiles);

      // 3. Save deployment record in database
      const deploymentRecord = await dataStore.createDeployment({
        store_id: store.id,
        vercel_project_id: result.projectId || store.vercel_project_id || null,
        vercel_deployment_id: result.deploymentId,
        deployment_url: result.url,
        live_url: result.status === 'READY' ? result.url : null,
        status: result.status,
      });

      // 4. Update store live_url and vercel_project_id
      const updatedStore = await dataStore.updateStore(store.id, {
        live_url: result.status === 'READY' ? result.url : store.live_url || result.url,
        vercel_project_id: result.projectId || store.vercel_project_id,
        is_deployed: result.status === 'READY',
      });

      const normalizedStatus = result.status === 'READY' ? 'live' : result.status.toLowerCase();

      res.status(200).json({
        success: true,
        message: 'Store deployed successfully',
        deploymentId: result.deploymentId,
        status: normalizedStatus,
        liveUrl: result.status === 'READY' ? result.url : null,
        deploymentUrl: result.url,
        isMock: result.isMock ?? false,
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
 * Checks latest deployment progress and history from database and Vercel.
 */
deploymentStatusRoutes.get(
  '/',
  requireAuth,
  verifyStoreOwnership,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const store = req.validatedStore!;
      const latest = await dataStore.getLatestDeployment(store.id);

      if (!latest) {
        res.status(200).json({
          success: true,
          status: 'not_deployed',
          message: 'No deployments found for this store',
          deploymentId: null,
          liveUrl: store.live_url || null,
          deploymentUrl: null,
        });
        return;
      }

      // Check current status if still marked as building
      let currentStatus = latest.status;
      let liveUrl = latest.live_url || store.live_url || null;

      if (latest.status === 'BUILDING') {
        try {
          const liveCheck = await vercelService.getDeploymentStatus(latest.vercel_deployment_id);
          currentStatus = liveCheck.status;
          if (currentStatus === 'READY') {
            liveUrl = liveCheck.url || latest.deployment_url;
            await dataStore.updateDeploymentByVercelId(latest.vercel_deployment_id, {
              status: 'READY',
              live_url: liveUrl,
            });
            await dataStore.updateStore(store.id, {
              live_url: liveUrl,
              is_deployed: true,
            });
          } else if (currentStatus === 'ERROR' || currentStatus === 'CANCELED') {
            await dataStore.updateDeploymentByVercelId(latest.vercel_deployment_id, {
              status: currentStatus,
            });
          }
        } catch {
          // Keep current status if external check fails
        }
      }

      const normalizedStatus = currentStatus === 'READY' ? 'live' : currentStatus.toLowerCase();

      res.status(200).json({
        success: true,
        deploymentId: latest.vercel_deployment_id,
        status: normalizedStatus,
        deploymentUrl: latest.deployment_url,
        liveUrl,
        createdAt: latest.created_at,
        updatedAt: latest.updated_at,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default deployRoutes;
