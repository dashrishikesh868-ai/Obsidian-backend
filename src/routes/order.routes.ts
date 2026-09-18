import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoreOwnership } from '../middleware/storeOwnership.js';
import { validateRequest } from '../middleware/validate.js';
import { dataStore } from '../services/dataStore.js';

const router = Router({ mergeParams: true });

const createOrderSchema = z.object({
  product_id: z.string().optional().nullable(),
  customer_name: z.string().min(1, 'Customer name is required'),
  product_name: z.string().min(1, 'Product name is required'),
  quantity: z.coerce.number().int().positive().default(1),
  total_price: z.coerce.number().positive(),
  status: z.enum(['pending', 'processing', 'completed', 'cancelled']).default('pending'),
});

/**
 * GET /api/stores/:id/orders
 * Retrieves store orders for store owner
 */
router.get(
  '/',
  requireAuth,
  verifyStoreOwnership,
  async (req, res, next) => {
    try {
      const storeId = req.params.id;
      const orders = await dataStore.getOrdersByStoreId(storeId);
      res.status(200).json({ orders });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/stores/:id/orders
 * Customer order placement (supports live storefront checkout)
 */
router.post(
  '/',
  validateRequest({ body: createOrderSchema }),
  async (req, res, next) => {
    try {
      const storeId = req.params.id;
      const store = await dataStore.getStoreById(storeId);
      if (!store) {
        res.status(404).json({ error: 'Not Found', message: 'Store not found' });
        return;
      }

      const orderData = req.body;
      const order = await dataStore.createOrder({
        store_id: storeId,
        product_id: orderData.product_id || null,
        customer_name: orderData.customer_name,
        product_name: orderData.product_name,
        quantity: orderData.quantity,
        total_price: orderData.total_price,
        status: orderData.status || 'pending',
      });

      res.status(201).json({
        message: 'Order created successfully',
        order,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
