import { Hono } from 'hono';
import type { AppVars, Env } from './types.js';
import { ensureBootstrapped } from './lib/schema.js';
import { authSettingsApp } from './routes/auth-settings.js';
import { familiesClassesApp } from './routes/families-classes.js';
import { learningHomeApp } from './routes/learning-messaging-home.js';

const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

app.use('/api/*', async (c, next) => {
  await ensureBootstrapped(
    c.env.DB,
    c.env.AUTO_SEED_DEMO !== 'false',
    c.env.APP_TIMEZONE || 'Asia/Jakarta',
  );
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});

app.route('/api', authSettingsApp);
app.route('/api', familiesClassesApp);
app.route('/api', learningHomeApp);

app.all('/api/*', (c) => c.json({ error: 'Endpoint tidak ditemukan.' }, 404));

app.onError((err, c) => {
  console.error('Worker error:', err.message);
  return c.json({ error: 'Terjadi kendala pada server Cloudflare. Silakan coba kembali.' }, 500);
});

// Fallback for static assets / SPA routing
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
