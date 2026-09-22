import { env } from '../config/env.js';
import { StoreRecord } from '../types/index.js';
import { GeneratedFile } from './generatorService.js';

export interface VercelDeploymentResult {
  deploymentId: string;
  url: string;
  status: 'BUILDING' | 'READY' | 'ERROR' | 'CANCELED';
  projectId?: string;
  isMock?: boolean;
  error?: string;
}

export const vercelService = {
  isConfigured(): boolean {
    return (
      Boolean(env.VERCEL_API_TOKEN) &&
      !env.VERCEL_API_TOKEN.includes('sample_') &&
      env.VERCEL_API_TOKEN.length > 10
    );
  },

  /**
   * Compiles storefront and creates a Vercel deployment.
   * Automatically reuses existing store.vercel_project_id to prevent duplicate projects.
   * Performs quick initial polling (up to ~10s) to return a live READY URL immediately if fast.
   */
  async deployStore(store: StoreRecord, files: GeneratedFile[]): Promise<VercelDeploymentResult> {
    if (!this.isConfigured() || env.NODE_ENV === 'test') {
      // Offline / Developer Mock Simulation
      const simulatedId = `dpl_mock_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
      const baseDomain = env.VERCEL_PROJECT_BASE_DOMAIN || 'vercel.app';
      const liveUrl = `https://${store.slug}.${baseDomain}`;
      const projectId = store.vercel_project_id || `prj_${store.slug}`;

      return {
        deploymentId: simulatedId,
        url: liveUrl,
        status: 'READY',
        projectId,
        isMock: true,
      };
    }

    try {
      let endpoint = 'https://api.vercel.com/v13/deployments';
      if (env.VERCEL_TEAM_ID) {
        endpoint += `?teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}`;
      }

      const projectName = `obsidian-${store.slug}`.toLowerCase().replace(/[^a-z0-9-_]/g, '-');

      const payload: any = {
        name: projectName,
        files: files.map((f) => ({
          file: f.file,
          data: f.data,
          encoding: f.encoding || 'utf-8',
        })),
        projectSettings: {
          framework: null,
        },
      };

      // Reuse existing Vercel project ID if already established for this store
      if (store.vercel_project_id) {
        payload.project = store.vercel_project_id;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.VERCEL_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Vercel API error (${response.status}): ${errorBody}`);
      }

      const data = (await response.json()) as any;
      const deploymentId = data.id;
      const initialUrl = data.url ? `https://${data.url}` : `https://${store.slug}.vercel.app`;
      const projectId = data.projectId || store.vercel_project_id;

      let finalStatus: 'BUILDING' | 'READY' | 'ERROR' | 'CANCELED' =
        data.readyState === 'READY'
          ? 'READY'
          : data.readyState === 'ERROR'
          ? 'ERROR'
          : data.readyState === 'CANCELED'
          ? 'CANCELED'
          : 'BUILDING';

      let finalUrl = initialUrl;

      // Quick polling: if not immediately ready, poll every 1.5s for up to 6 iterations (~9s)
      if (finalStatus === 'BUILDING') {
        for (let i = 0; i < 6; i++) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          try {
            const check = await this.getDeploymentStatus(deploymentId);
            if (check.status === 'READY') {
              finalStatus = 'READY';
              finalUrl = check.url || finalUrl;
              break;
            }
            if (check.status === 'ERROR' || check.status === 'CANCELED') {
              finalStatus = check.status;
              break;
            }
          } catch {
            // Non-blocking check failure
          }
        }
      }

      return {
        deploymentId,
        url: finalUrl,
        status: finalStatus,
        projectId,
        isMock: false,
      };
    } catch (err: any) {
      // Redact any Authorization tokens from logs
      const sanitized = (err.message || '').replace(/Bearer\s+[a-zA-Z0-9_\-]+/gi, 'Bearer [REDACTED]');
      console.error('[Vercel] Deployment error:', sanitized);
      throw new Error(`Deployment orchestration error: ${sanitized}`);
    }
  },

  /**
   * Retrieves deployment state directly from Vercel API.
   */
  async getDeploymentStatus(deploymentId: string): Promise<VercelDeploymentResult> {
    if (!this.isConfigured() || deploymentId.startsWith('dpl_mock_') || env.NODE_ENV === 'test') {
      return {
        deploymentId,
        url: `https://sample.vercel.app`,
        status: 'READY',
        isMock: true,
      };
    }

    let endpoint = `https://api.vercel.com/v13/deployments/${deploymentId}`;
    if (env.VERCEL_TEAM_ID) {
      endpoint += `?teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}`;
    }

    try {
      const response = await fetch(endpoint, {
        headers: {
          Authorization: `Bearer ${env.VERCEL_API_TOKEN}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to check deployment status (${response.status}): ${response.statusText}`);
      }

      const data = (await response.json()) as any;
      const status: 'BUILDING' | 'READY' | 'ERROR' | 'CANCELED' =
        data.readyState === 'READY'
          ? 'READY'
          : data.readyState === 'ERROR'
          ? 'ERROR'
          : data.readyState === 'CANCELED'
          ? 'CANCELED'
          : 'BUILDING';

      return {
        deploymentId: data.id,
        url: data.url ? `https://${data.url}` : '',
        status,
        projectId: data.projectId,
        isMock: false,
      };
    } catch (err: any) {
      const sanitized = (err.message || '').replace(/Bearer\s+[a-zA-Z0-9_\-]+/gi, 'Bearer [REDACTED]');
      throw new Error(sanitized);
    }
  },
};
