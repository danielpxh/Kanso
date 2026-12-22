import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { requireAuth } from './auth.js';
import { apiNotFound, errorHandler, forbidden } from './http.js';
import { noopRealtime, originAllowed } from './realtime.js';
import { authRoutes } from './routes/auth.js';
import { oauthRoutes } from './routes/oauth.js';
import { boardRoutes } from './routes/boards.js';
import { listRoutes } from './routes/lists.js';
import { cardRoutes } from './routes/cards.js';
import { commentRoutes } from './routes/comments.js';
import { meRoutes } from './routes/me.js';
import { setCloudName } from './serialize.js';

const publicDir = path.join(import.meta.dirname, '..', 'public');

export function createApp(config) {
  const app = express();
  app.locals.realtime = noopRealtime;
  app.locals.config = config;
  setCloudName(config.cloudinary?.cloudName);
  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Local http (not localhost) would break if requests were forced to https.
          upgradeInsecureRequests: config.isProduction ? [] : null,
          // File attachments: uploads go straight to Cloudinary, previews load from its CDN.
          connectSrc: ["'self'", 'https://api.cloudinary.com'],
          imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com'],
        },
      },
      strictTransportSecurity: config.isProduction,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Cookie auth + SameSite=Lax blocks most CSRF. This also rejects cross-site
  // writes from browsers that send an Origin header.
  app.use('/api', (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!originAllowed(req.headers.origin, req.headers.host)) return next(forbidden('Cross-site request blocked.'));
    next();
  });

  if (config.rateLimit) {
    app.use('/api', rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));
    const authLimiter = rateLimit({
      windowMs: 15 * 60_000,
      limit: 20,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { error: 'Too many attempts. Try again in a few minutes.' },
    });
    app.use(['/api/auth/login', '/api/auth/register', '/api/auth/me/password'], authLimiter);
  }

  app.get('/api/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({ ok: dbUp });
  });

  const auth = requireAuth(config);
  app.use('/api/auth', authRoutes(config));
  app.use('/api/auth', oauthRoutes(config));
  app.use('/api/boards', auth, boardRoutes());
  app.use('/api/lists', auth, listRoutes());
  app.use('/api/cards', auth, cardRoutes());
  app.use('/api/comments', auth, commentRoutes());
  app.use('/api/me', auth, meRoutes());
  app.use('/api', apiNotFound);

  // No build step means no hashed file names, so browsers must check for a new
  // version on every load. Unchanged files still come back as a quick 304.
  app.use(express.static(publicDir, { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
  app.use(errorHandler);
  return app;
}
