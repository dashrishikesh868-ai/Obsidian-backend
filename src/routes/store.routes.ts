import { Router } from 'express';
import multer from 'multer';
import slugify from 'slugify';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoreOwnership } from '../middleware/storeOwnership.js';
import { validateRequest } from '../middleware/validate.js';
import { AuthenticatedRequest } from '../types/index.js';
import { dataStore } from '../services/dataStore.js';
import { storageService } from '../services/storageService.js';
import { templateService } from '../services/templateService.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
});

const createStoreSchema = z.object({
  name: z.string().min(2, 'Store name must have at least 2 characters').max(100),
  business_type: z.string().min(2, 'Business type is required'),
  description: z.string().optional(),
  currency: z.string().default('₹'),
  address: z.string().optional(),
  address_method: z.string().default('manual'),
  contact_email: z.string().email().optional().or(z.literal('')),
  contact_phone: z.string().optional().or(z.literal('')),
  social_links: z
    .object({
      instagram: z.string().optional(),
      facebook: z.string().optional(),
      twitter: z.string().optional(),
      whatsapp: z.string().optional(),
    })
    .optional(),
  selected_template_id: z.string().default('obsidian-classic'),
});

const updateStoreSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().optional().nullable(),
  currency: z.string().optional(),
  logo_url: z.string().url().optional().nullable().or(z.literal('')),
  banner_url: z.string().url().optional().nullable().or(z.literal('')),
  contact_email: z.string().email().optional().nullable().or(z.literal('')),
  contact_phone: z.string().optional().nullable().or(z.literal('')),
  address: z.string().optional().nullable(),
  address_method: z.string().optional(),
  social_links: z
    .object({
      instagram: z.string().optional(),
      facebook: z.string().optional(),
      twitter: z.string().optional(),
      whatsapp: z.string().optional(),
    })
    .optional(),
  selected_template_id: z.string().optional(),
});

const selectTemplateSchema = z.object({
  templateId: z.string().min(1, 'templateId is required'),
});

/**
 * Helper to generate a unique slug
 */
async function generateUniqueSlug(name: string): Promise<string> {
  const baseSlug = slugify(name, { lower: true, strict: true }) || 'store';
  let slug = baseSlug;
  let collision = await dataStore.getStoreBySlug(slug);

  while (collision) {
    const suffix = Math.random().toString(36).substring(2, 6);
    slug = `${baseSlug}-${suffix}`;
    collision = await dataStore.getStoreBySlug(slug);
  }

  return slug;
}

/**
 * GET /api/stores/me
 * Retrieves current user's store(s)
 */
router.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const stores = await dataStore.getStoresByUserId(req.currentUser!.id);
    res.status(200).json({ stores });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/stores
 * Creates a new store profile
 */
router.post(
  '/',
  requireAuth,
  validateRequest({ body: createStoreSchema }),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const {
        name,
        business_type,
        description,
        currency,
        address,
        address_method,
        contact_email,
        contact_phone,
        social_links,
        selected_template_id,
      } = req.body;

      const slug = await generateUniqueSlug(name);

      const newStore = await dataStore.createStore({
        user_id: req.currentUser!.id,
        name,
        slug,
        business_type,
        description: description || null,
        currency: currency || '₹',
        address: address || null,
        address_method: address_method || 'manual',
        contact_email: contact_email || req.currentUser!.email,
        contact_phone: contact_phone || null,
        social_links: social_links || { instagram: '', facebook: '', twitter: '', whatsapp: '' },
        selected_template_id: selected_template_id || 'obsidian-classic',
      });

      res.status(201).json({
        message: 'Store created successfully',
        store: newStore,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/stores/:id
 * Get single store details
 */
router.get(
  '/:id',
  requireAuth,
  verifyStoreOwnership,
  async (req: AuthenticatedRequest, res) => {
    res.status(200).json({ store: req.validatedStore });
  }
);

/**
 * PATCH /api/stores/:id
 * Updates store details & branding
 */
router.patch(
  '/:id',
  requireAuth,
  verifyStoreOwnership,
  validateRequest({ body: updateStoreSchema }),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const updated = await dataStore.updateStore(req.params.id, req.body);
      res.status(200).json({
        message: 'Store updated successfully',
        store: updated,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/stores/:id/upload
 * Uploads store/product media to Supabase Storage
 */
router.post(
  '/:id/upload',
  requireAuth,
  verifyStoreOwnership,
  upload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Bad Request', message: 'No file uploaded' });
        return;
      }

      const category = (req.body.category as 'logo' | 'banner' | 'product') || 'product';

      const result = await storageService.uploadAsset({
        buffer: req.file.buffer,
        mimetype: req.file.mimetype,
        originalName: req.file.originalname,
        storeId: req.params.id,
        category,
      });

      // If user uploaded a logo or banner, optionally update the store immediately
      if (category === 'logo') {
        await dataStore.updateStore(req.params.id, { logo_url: result.url });
      } else if (category === 'banner') {
        await dataStore.updateStore(req.params.id, { banner_url: result.url });
      }

      res.status(200).json({
        message: 'Asset uploaded successfully',
        url: result.url,
        path: result.path,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/stores/:id/select-template
 * Binds template to store
 */
router.post(
  '/:id/select-template',
  requireAuth,
  verifyStoreOwnership,
  validateRequest({ body: selectTemplateSchema }),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { templateId } = req.body;
      const template = templateService.getTemplateById(templateId);

      const updated = await dataStore.updateStore(req.params.id, {
        selected_template_id: template.id,
      });

      res.status(200).json({
        message: 'Template selected successfully',
        store: updated,
        template,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
