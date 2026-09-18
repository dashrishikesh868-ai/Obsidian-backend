import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { generalRateLimiter } from './middleware/rateLimiter.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';

import authRoutes from './routes/auth.routes.js';
import storeRoutes from './routes/store.routes.js';
import productRoutes from './routes/product.routes.js';
import orderRoutes from './routes/order.routes.js';
import templateRoutes from './routes/template.routes.js';
import deployRoutes from './routes/deploy.routes.js';
import publicRoutes from './routes/public.routes.js';

export function createApp(): Express {
  const app = express();

  // Security and utilities
  app.use(helmet());
  app.use(
    cors({
      origin: [
        env.ALLOWED_ORIGIN,
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:3000',
        'http://127.0.0.1:3000',
      ],
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-mock-user-id', 'x-mock-user-email', 'x-mock-user-name'],
    })
  );

  if (env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  // Body parsers
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // General rate limiter
  app.use('/api', generalRateLimiter);

  // Health and System Check
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'healthy',
      service: 'obsidian-backend',
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
    });
  });

  app.get('/', (_req, res) => {
    res.status(200).json({
      name: 'OBSIDIAN Storefront Backend Service',
      version: '1.0.0',
      documentation: '/api/docs',
      health: '/health',
    });
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/stores/:id/products', productRoutes);
  app.use('/api/stores/:id/orders', orderRoutes);
  app.use('/api/stores/:id/deploy', deployRoutes);
  app.use('/api/stores/:id/deployment-status', deployRoutes);
  app.use('/api/stores', storeRoutes);
  app.use('/api/templates', templateRoutes);
  app.use('/api/public', publicRoutes);

  // Error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
