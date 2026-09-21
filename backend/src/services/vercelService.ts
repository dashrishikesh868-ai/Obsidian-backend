import { env } from '../config/env.js';
import { StoreRecord } from '../types/index.js';
import { GeneratedFile } from './generatorService.js';

export interface VercelDeploymentResult {
  deploymentId: string;
  url: string;
  status: 'BUILDING' | 'READY' | 'ERROR';
  projectId?: string;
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

  async deployStore(store: StoreRecord, files: GeneratedFile[]): Promise<VercelDeploymentResult> {
    if (!this.isConfigured()) {
      // Offline / Developer Mock Simulation
      const simulatedId = `dpl_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
      const baseDomain = env.VERCEL_PROJECT_BASE_DOMAIN || 'vercel.app';
      const liveUrl = `https://${store.slug}.${baseDomain}`;

      return {
        deploymentId: simulatedId,
        url: liveUrl,
        status: 'READY',
        projectId: `prj_${store.slug}`,
      };
    }

    try {
      let endpoint = 'https://api.vercel.com/v13/deployments';
      if (env.VERCEL_TEAM_ID) {
        endpoint += `?teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}`;
      }

      const projectName = `obsidian-${store.slug}`.toLowerCase().replace(/[^a-z0-9-_]/g, '-');

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.VERCEL_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: projectName,
          files: files.map((f) => ({
            file: f.file,
            data: f.data,
            encoding: f.encoding || 'utf-8',
          })),
          projectSettings: {
            framework: null,
          },
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Vercel API error (${response.status}): ${errorBody}`);
      }

      const data = (await response.json()) as any;
      const deploymentId = data.id;
      const liveUrl = data.url ? `https://${data.url}` : `https://${store.slug}.vercel.app`;

      return {
        deploymentId,
        url: liveUrl,
        status: data.readyState === 'READY' ? 'READY' : 'BUILDING',
        projectId: data.projectId,
      };
    } catch (err: any) {
      console.error('Failed to deploy to Vercel:', err);
      throw new Error(`Deployment orchestration error: ${err.message}`);
    }
  },

  async getDeploymentStatus(deploymentId: string): Promise<VercelDeploymentResult> {
    if (!this.isConfigured() || deploymentId.startsWith('dpl_')) {
      return {
        deploymentId,
        url: `https://sample.vercel.app`,
        status: 'READY',
      };
    }

    let endpoint = `https://api.vercel.com/v13/deployments/${deploymentId}`;
    if (env.VERCEL_TEAM_ID) {
      endpoint += `?teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}`;
    }

    const response = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${env.VERCEL_API_TOKEN}`,
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to check deployment status: ${response.statusText}`);
    }

    const data = (await response.json()) as any;
    return {
      deploymentId: data.id,
      url: `https://${data.url}`,
      status: data.readyState === 'READY' ? 'READY' : data.readyState === 'ERROR' ? 'ERROR' : 'BUILDING',
    };
  },
};
