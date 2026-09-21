import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoreOwnership } from '../middleware/storeOwnership.js';
import { validateRequest } from '../middleware/validate.js';
import { dataStore } from '../services/dataStore.js';
import { realtimeService } from '../services/realtimeService.js';
import { toFrontendOrder, generateNumericId } from '../types/index.js';

const router = Router({ mergeParams: true });

const createOrderSchema = z.object({
  id: z.coerce.number().optional(),
  client_id: z.coerce.number().optional(),
  productId: z.union([z.string(), z.number()]).optional().nullable(),
  product_id: z.union([z.string(), z.number()]).optional().nullable(),
  customerName: z.string().optional(),
  customer_name: z.string().optional(),
  productName: z.string().optional(),
  product_name: z.string().optional(),
  quantity: z.coerce.number().int().positive('Quantity must be greater than zero').default(1),
  totalPrice: z.coerce.number().optional(),
  total_price: z.coerce.number().optional(),
  status: z.enum(['pending', 'processing', 'completed', 'cancelled']).default('pending'),
});

const updateOrderStatusSchema = z.object({
  status: z.enum(['pending', 'processing', 'completed', 'cancelled']),
});

/**
 * GET /api/stores/:id/orders
 * Retrieves store orders formatted for the frontend dashboard
 */
router.get(
  '/',
  requireAuth,
  verifyStoreOwnership,
  async (req, res, next) => {
    try {
      const storeId = req.params.id;
      const orders = await dataStore.getOrdersByStoreId(storeId);
      const products = await dataStore.getProductsByStoreId(storeId);

      // Map product internal UUID to client numeric ID
      const productClientIdMap = new Map<string, number>();
      for (const p of products) {
        if (p.client_id !== undefined && p.client_id !== null) {
          productClientIdMap.set(p.id, Number(p.client_id));
        }
      }

      res.status(200).json({
        orders: orders.map((o) =>
          toFrontendOrder(o, o.product_id ? productClientIdMap.get(o.product_id) : null)
        ),
        rawOrders: orders,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/stores/:id/orders
 * Atomic customer order placement with server-calculated price and verified stock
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

      const b = req.body;
      const rawProductId = b.productId !== undefined ? b.productId : b.product_id;
      const customerName = (b.customerName || b.customer_name || 'Valued Customer').trim();
      const quantity = b.quantity ?? 1;
      const clientId = b.id || b.client_id || generateNumericId();

      // Find product if specified
      let matchedProduct = null;
      if (rawProductId) {
        matchedProduct = await dataStore.getProductByClientOrBackendId(storeId, rawProductId);
      }

      if (!matchedProduct) {
        // If product cannot be resolved, check if product name was provided directly
        if (!b.productName && !b.product_name) {
          res.status(400).json({ error: 'Bad Request', message: 'A valid product is required to place an order.' });
          return;
        }

        // Create standalone order if product id wasn't matched
        const order = await dataStore.createOrder({
          store_id: storeId,
          product_id: null,
          client_id: clientId,
          customer_name: customerName,
          product_name: b.productName || b.product_name,
          quantity,
          total_price: Number(b.totalPrice || b.total_price || 0),
          status: b.status || 'pending',
        });

        const formatted = toFrontendOrder(order);
        realtimeService.broadcast(storeId, 'ORDER_CREATED', { order: formatted });

        res.status(201).json({
          message: 'Order created successfully',
          order: formatted,
          rawOrder: order,
        });
        return;
      }

      // Execute atomic order placement with inventory lock & deduction
      const { order, remainingStock } = await dataStore.placeOrderAtomic({
        store_id: storeId,
        product_id: matchedProduct.id,
        client_id: clientId,
        customer_name: customerName,
        quantity,
        status: b.status || 'pending',
      });

      const formatted = toFrontendOrder(order, matchedProduct.client_id ? Number(matchedProduct.client_id) : null);

      realtimeService.broadcast(storeId, 'ORDER_CREATED', { order: formatted });
      realtimeService.broadcast(storeId, 'STOCK_UPDATED', {
        productId: matchedProduct.client_id || matchedProduct.id,
        stock: remainingStock,
      });

      res.status(201).json({
        message: 'Order created successfully',
        order: formatted,
        rawOrder: order,
        remainingStock,
      });
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (
        msg.toLowerCase().includes('insufficient') ||
        msg.toLowerCase().includes('stock') ||
        msg.toLowerCase().includes('inventory')
      ) {
        res.status(400).json({
          success: false,
          error: 'INSUFFICIENT_STOCK',
          message: err.message,
        });
        return;
      }
      next(err);
    }
  }
);

/**
 * PATCH /api/stores/:id/orders/:orderId/status
 * Updates order status (pending, processing, completed, cancelled)
 */
router.patch(
  '/:orderId/status',
  requireAuth,
  verifyStoreOwnership,
  validateRequest({ body: updateOrderStatusSchema }),
  async (req, res, next) => {
    try {
      const { orderId, id: storeId } = req.params;
      const { status } = req.body;

      const existing = await dataStore.getOrderByClientOrBackendId(storeId, orderId);
      if (!existing || existing.store_id !== storeId) {
        res.status(404).json({ error: 'Not Found', message: 'Order not found in this store' });
        return;
      }

      const updated = await dataStore.updateOrderStatus(existing.id, status);
      const formatted = toFrontendOrder(updated);

      realtimeService.broadcast(storeId, 'ORDER_UPDATED', { order: formatted });

      res.status(200).json({
        message: 'Order status updated successfully',
        order: formatted,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/stores/:id/orders/:orderId
 * Deletes an order from the store
 */
router.delete(
  '/:orderId',
  requireAuth,
  verifyStoreOwnership,
  async (req, res, next) => {
    try {
      const { orderId, id: storeId } = req.params;

      const existing = await dataStore.getOrderByClientOrBackendId(storeId, orderId);
      if (!existing || existing.store_id !== storeId) {
        res.status(404).json({ error: 'Not Found', message: 'Order not found in this store' });
        return;
      }

      await dataStore.deleteOrder(existing.id);
      realtimeService.broadcast(storeId, 'ORDER_DELETED', {
        id: existing.client_id || existing.id,
        backendId: existing.id,
      });

      res.status(200).json({
        message: 'Order deleted successfully',
        deletedId: existing.client_id || existing.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
