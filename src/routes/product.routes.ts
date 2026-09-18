import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoreOwnership } from '../middleware/storeOwnership.js';
import { validateRequest } from '../middleware/validate.js';
import { dataStore } from '../services/dataStore.js';

const router = Router({ mergeParams: true });

const createProductSchema = z.object({
  name: z.string().min(1, 'Product name is required').max(200),
  price: z.coerce.number().positive('Price must be greater than zero'),
  discount_price: z.coerce.number().positive().optional().nullable(),
  stock: z.coerce.number().int().nonnegative().default(10),
  emoji: z.string().default('📦'),
  category: z.string().default('General'),
  description: z.string().optional().nullable(),
  image_url: z.string().url().optional().nullable().or(z.literal('')),
  status: z.enum(['active', 'draft', 'archived']).default('active'),
});

const updateProductSchema = createProductSchema.partial();

const productQuerySchema = z.object({
  search: z.string().optional(),
  category: z.string().optional(),
});

/**
 * GET /api/stores/:id/products
 * Lists all store products (with optional search and category filters)
 */
router.get(
  '/',
  validateRequest({ query: productQuerySchema }),
  async (req, res, next) => {
    try {
      const storeId = req.params.id;
      const { search, category } = req.query as { search?: string; category?: string };

      const products = await dataStore.getProductsByStoreId(storeId, { search, category });
      res.status(200).json({ products });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/stores/:id/products
 * Creates a new product for the store
 */
router.post(
  '/',
  requireAuth,
  verifyStoreOwnership,
  validateRequest({ body: createProductSchema }),
  async (req, res, next) => {
    try {
      const storeId = req.params.id;
      const productData = req.body;

      const product = await dataStore.createProduct({
        store_id: storeId,
        name: productData.name,
        price: productData.price,
        discount_price: productData.discount_price || null,
        stock: productData.stock ?? 10,
        emoji: productData.emoji || '📦',
        category: productData.category || 'General',
        description: productData.description || null,
        image_url: productData.image_url || null,
        status: productData.status || 'active',
      });

      res.status(201).json({
        message: 'Product created successfully',
        product,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/stores/:id/products/:productId
 * Modifies an existing product
 */
router.put(
  '/:productId',
  requireAuth,
  verifyStoreOwnership,
  validateRequest({ body: updateProductSchema }),
  async (req, res, next) => {
    try {
      const { productId, id: storeId } = req.params;

      const existing = await dataStore.getProductById(productId);
      if (!existing || existing.store_id !== storeId) {
        res.status(404).json({ error: 'Not Found', message: 'Product not found in this store' });
        return;
      }

      const updated = await dataStore.updateProduct(productId, req.body);
      res.status(200).json({
        message: 'Product updated successfully',
        product: updated,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/stores/:id/products/:productId
 * Deletes a product from the store
 */
router.delete(
  '/:productId',
  requireAuth,
  verifyStoreOwnership,
  async (req, res, next) => {
    try {
      const { productId, id: storeId } = req.params;

      const existing = await dataStore.getProductById(productId);
      if (!existing || existing.store_id !== storeId) {
        res.status(404).json({ error: 'Not Found', message: 'Product not found in this store' });
        return;
      }

      await dataStore.deleteProduct(productId);
      res.status(200).json({ message: 'Product deleted successfully' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
