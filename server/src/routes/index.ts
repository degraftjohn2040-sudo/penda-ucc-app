import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth.js';
import { listingRoutes } from './listings.js';
import { unlockRoutes } from './unlock.js';
import { bookingRoutes } from './bookings.js';
import { managerRoutes } from './manager.js';
import { adminRoutes } from './admin.js';
import { supportRoutes } from './support.js';
import { mediaRoutes } from './media.js';
import { publicRoutes } from './public.js';
import { assistantRoutes } from './assistant.js';
import { opsRoutes } from './ops.js';

export function registerRoutes(app: FastifyInstance) {
  app.register(publicRoutes);
  app.register(authRoutes);
  app.register(listingRoutes);
  app.register(unlockRoutes);
  app.register(bookingRoutes);
  app.register(managerRoutes);
  app.register(adminRoutes);
  app.register(supportRoutes);
  app.register(mediaRoutes);
  app.register(assistantRoutes);
  app.register(opsRoutes);
}
