import { Router } from 'express';
import { dataStore } from '../services/dataStore.js';
import { templateService } from '../services/templateService.js';

const router = Router();

/**
 * GET /api/public/store/:slug
 * Public read-only endpoint for storefront rendering
 */
router.get('/store/:slug', async (req, res, next) => {
  try {
    const { slug } = req.params;
    const store = await dataStore.getStoreBySlug(slug);

    if (!store) {
      res.status(404).json({ error: 'Not Found', message: 'Storefront not found' });
      return;
    }

    const products = await dataStore.getProductsByStoreId(store.id, { search: undefined });
    const activeProducts = products.filter((p) => p.status === 'active');
    const template = templateService.getTemplateById(store.selected_template_id);

    // Filter out internal user id for public endpoint
    const { user_id, ...publicStore } = store;

    res.status(200).json({
      store: publicStore,
      template,
      products: activeProducts,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
