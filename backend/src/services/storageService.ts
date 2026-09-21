import { randomUUID } from 'crypto';
import path from 'path';
import { env } from '../config/env.js';
import { getSupabaseClient, isLiveSupabaseConfigured } from './supabase.js';

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

export interface UploadFileOptions {
  buffer: Buffer;
  mimetype: string;
  originalName: string;
  storeId: string;
  category?: 'logo' | 'banner' | 'product';
}

export const storageService = {
  async uploadAsset(options: UploadFileOptions): Promise<{ url: string; path: string }> {
    const { buffer, mimetype, originalName, storeId, category = 'product' } = options;

    if (!ALLOWED_MIME_TYPES.includes(mimetype)) {
      throw new Error(
        `Invalid file type '${mimetype}'. Only JPEG, PNG, and WebP images are allowed.`
      );
    }

    if (buffer.length > MAX_FILE_SIZE) {
      throw new Error('File size exceeds the 5MB limit.');
    }

    const ext = path.extname(originalName) || `.${mimetype.split('/')[1]}`;
    const sanitizedFilename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
    const storagePath = `stores/${storeId}/${category}/${sanitizedFilename}`;

    if (isLiveSupabaseConfigured()) {
      const client = getSupabaseClient();
      const bucket = env.SUPABASE_STORAGE_BUCKET;

      const { error } = await client.storage
        .from(bucket)
        .upload(storagePath, buffer, {
          contentType: mimetype,
          upsert: true,
        });

      if (error) {
        throw new Error(`Supabase Storage upload failed: ${error.message}`);
      }

      const { data } = client.storage.from(bucket).getPublicUrl(storagePath);
      return {
        url: data.publicUrl,
        path: storagePath,
      };
    }

    // Local / Dev Fallback: Return simulated CDN URL
    const simulatedUrl = `https://storage.obsidian.store/${storagePath}`;
    return {
      url: simulatedUrl,
      path: storagePath,
    };
  },
};
