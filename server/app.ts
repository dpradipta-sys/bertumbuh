import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import fs from 'node:fs';
import { authRouter } from './routes/auth.js';
import { settingsRouter } from './routes/settings.js';
import { familiesRouter } from './routes/families.js';
import { classesRouter } from './routes/classes.js';
import { learningRouter } from './routes/learning.js';
import { messagingRouter } from './routes/messaging.js';
import { homeRouter } from './routes/home.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timezone: 'Asia/Jakarta' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', settingsRouter);
  app.use('/api', familiesRouter);
  app.use('/api', classesRouter);
  app.use('/api', learningRouter);
  app.use('/api', messagingRouter);
  app.use('/api', homeRouter);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
  });

  // Serve built frontend in production
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Centralized error handler (no stack traces leaked to client!)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err.message?.includes('Format file') || err.message?.includes('File too large')) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('Server error:', err.message);
    res.status(500).json({ error: 'Terjadi kendala pada server. Silakan coba kembali.' });
  });

  return app;
}
