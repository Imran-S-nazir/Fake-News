// Must be the first import so env vars exist before other modules read them
import 'dotenv/config';

import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { apiRouter } from './server/routes/api';
import { authRouter } from './server/routes/auth';
import { getDatabase } from './server/db';
import { startTelegramBot } from './server/telegramBot';

import http from 'http';

async function startServer(initialPort: number = Number(process.env.PORT) || 3001) {
  // Initialize SQLite database and seed initial demo data
  getDatabase();

  const app = express();
  const httpServer = http.createServer(app);
  // Behind a hosting proxy (Render, Railway, nginx) the client's IP is in X-Forwarded-For; the per-IP check limits need it.
  // TRUST_PROXY=1 trusts one proxy hop (set in render.yaml); unset locally, where there is no proxy.
  const trustProxy = process.env.TRUST_PROXY?.trim();
  if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);

  // JSON and URL-encoded body parsers
  // Uploads arrive as base64 data URLs (4/3 of the file size): 36 MB fits the 25 MB media limit plus the JSON around it
  app.use(express.json({ limit: '36mb' }));
  app.use(express.urlencoded({ extended: true, limit: '36mb' }));

  // Request logger
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      console.log(`[API] ${req.method} ${req.path}`);
    }
    next();
  });

  // Mount API & Auth Routers
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);

  // Vite middleware for development vs static build for production
  // The bundled build (dist/server.cjs) always serves the static frontend
  const isProduction = process.env.NODE_ENV === 'production' || /server\.cjs$/.test(process.argv[1] || '');
  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  function tryListen(port: number, maxAttempts: number = 10) {
    httpServer.listen(port, '0.0.0.0', () => {
      console.log(`\n======================================================`);
      console.log(`  TruthCheck App is running and ready!`);
      console.log(`  Local URL:  http://localhost:${port}`);
      console.log(`======================================================\n`);
      // Telegram bot (only when TELEGRAM_BOT_TOKEN is set): long polling, so it works without a public URL
      startTelegramBot().catch((err) => console.warn('[Telegram] failed to start:', err?.message || err));
    });

    httpServer.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE' && maxAttempts > 0) {
        console.warn(`[Port ${port} is in use, automatically trying port ${port + 1}...]`);
        httpServer.removeAllListeners('error');
        tryListen(port + 1, maxAttempts - 1);
      } else {
        console.error('Server error:', err);
      }
    });
  }

  tryListen(initialPort);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
