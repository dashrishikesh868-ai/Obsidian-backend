import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validateRequest } from '../middleware/validate.js';
import { locationService } from '../services/locationService.js';

const router = Router();

const geocodeSchema = z.object({
  address: z.string().min(1, 'Address is required'),
});

const placeDetailsSchema = z.object({
  placeId: z.string().min(1, 'placeId is required'),
});

/**
 * POST /api/maps/geocode
 * Resolves address string to coordinates and place details
 */
router.post(
  '/geocode',
  requireAuth,
  validateRequest({ body: geocodeSchema }),
  async (req, res, next) => {
    try {
      const { address } = req.body;
      const result = await locationService.geocode(address);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/maps/place-details
 * Retrieves verified place details from place ID
 */
router.post(
  '/place-details',
  requireAuth,
  validateRequest({ body: placeDetailsSchema }),
  async (req, res, next) => {
    try {
      const { placeId } = req.body;
      const result = await locationService.getPlaceDetails(placeId);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
