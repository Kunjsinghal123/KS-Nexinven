
import 'dotenv/config';
import http from 'http';
import path from 'path';
import express from 'express';
import mongoose from 'mongoose';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { createServer as createViteServer } from 'vite';

import { connectDatabase, getDatabaseStatus } from './src/backend/config/db';
import { errorHandler, sanitizeBodyMiddleware } from './src/backend/middleware/auth';
import { attachWebSocketServer } from './src/backend/sockets/wsServer';

import { authRouter } from './src/backend/routes/authRoutes';
import { dashboardRouter } from './src/backend/routes/dashboardRoutes';
import { financeRouter } from './src/backend/routes/financeRoutes';
import { inventoryRouter } from './src/backend/routes/inventoryRoutes';
import { salesPurchaseRouter } from './src/backend/routes/salesPurchaseRoutes';
import { gstTallyRouter } from './src/backend/routes/gstTallyRoutes';
import { contactsLicensesRouter } from './src/backend/routes/contactsLicensesRoutes';
import { migrationSystemRouter } from './src/backend/routes/migrationSystemRoutes';
import { ecosystemRouter } from './src/backend/routes/ecosystemRoutes';
import { professionalRouter } from './src/backend/routes/professionalRoutes';
import {
  startMigrationWorker,
  stopMigrationWorker
} from './src/backend/services/migrationService';

import { runSchemaMigrations } from './src/backend/services/seedService';

export async function createNexinvenApp(options?: { ephemeralDb?: boolean }) {
  await connectDatabase({ ephemeral: options?.ephemeralDb });
  await runSchemaMigrations();

  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false
    })
  );

  // CORS Configuration
  const allowedOrigins = new Set<string>(
    [
      process.env.CORS_ORIGIN || '',
      process.env.APP_URL || '',
      'http://localhost:3000',
      'http://127.0.0.1:3000'
    ]
      .flatMap((value) => value.split(','))
      .map((value) => value.trim())
      .filter(Boolean)
  );

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;

    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET,POST,PUT,PATCH,DELETE,OPTIONS'
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-Branch-Id'
      );
    }

    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }

    next();
  });

  // Request Middleware
  app.use(express.json({ limit: '16mb' }));
  app.use(express.urlencoded({ extended: true, limit: '16mb' }));
  app.use(sanitizeBodyMiddleware);

  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false
    })
  );

  // Health Check
  app.get('/api/health', async (_req, res) => {
    try {
      if (
        mongoose.connection.readyState !== 1 ||
        !mongoose.connection.db
      ) {
        return res.status(503).json({
          status: 'error',
          service: 'nexinven-erp',
          database: {
            connected: false,
            state: getDatabaseStatus().state
          },
          timestamp: new Date().toISOString()
        });
      }

      await mongoose.connection.db.command({ ping: 1 });

      return res.status(200).json({
        status: 'ok',
        service: 'nexinven-erp',
        database: {
          ...getDatabaseStatus(),
          ping: 'success'
        },
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error('Health check failed:', error);

      return res.status(503).json({
        status: 'error',
        service: 'nexinven-erp',
        database: {
          connected: false,
          ping: 'failed'
        },
        timestamp: new Date().toISOString()
      });
    }
  });

  // API Routes
  app.use('/api/auth', authRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/finance', financeRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/trade', salesPurchaseRouter);
  app.use('/api/gst', gstTallyRouter);
  app.use('/api/contacts', contactsLicensesRouter);
  app.use('/api/admin', migrationSystemRouter);
  app.use('/api/ecosystem', ecosystemRouter);
  app.use('/api/professional', professionalRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found'
    });
  });

  app.use(errorHandler);

  return app;
}

async function startServer() {
  const app = await createNexinvenApp();

  const isProd = process.env.NODE_ENV === 'production';
  const backendOnly = process.env.BACKEND_ONLY === 'true';
  const frontendPort = Number(process.env.PORT || 3000);
  const backendPort = Number(process.env.BACKEND_PORT || 5001);

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');

    app.use(express.static(distDir));

    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });

    const server = http.createServer(app);
    attachWebSocketServer(server);
    startMigrationWorker();

    server.listen(frontendPort, '0.0.0.0', () => {
      console.log('--------------------------------');
      console.log('NEXINVEN PLATFORM STARTED (PRODUCTION)');
      console.log(`URL: http://localhost:${frontendPort}`);
      console.log(`Health: http://localhost:${frontendPort}/api/health`);
      console.log('Migration worker: active');
      console.log('--------------------------------');
    });

    const shutdown = (signal: string) => {
      console.log(`${signal} received. Shutting down NEXINVEN...`);
      stopMigrationWorker();
      server.close(() => {
        void mongoose.disconnect().finally(() => process.exit(0));
      });
      setTimeout(() => process.exit(1), 15000).unref();
    };

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    return;
  }

  // Development mode:
  // Backend API + WebSockets run on port 5001.
  // Vite frontend runs on port 3000 and proxies /api & /ws to backend 5001.
  const backendServer = http.createServer(app);
  attachWebSocketServer(backendServer);
  startMigrationWorker();

  await new Promise<void>((resolve, reject) => {
    backendServer.once('error', reject);
    backendServer.listen(backendPort, '0.0.0.0', () => resolve());
  });

  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;
  if (!backendOnly) {
    viteServer = await createViteServer({
      server: {
        host: '0.0.0.0',
        port: frontendPort,
        strictPort: true,
        proxy: {
          '/api': {
            target: `http://127.0.0.1:${backendPort}`,
            changeOrigin: true
          },
          '/ws': {
            target: `ws://127.0.0.1:${backendPort}`,
            ws: true
          }
        },
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {}
      },
      appType: 'spa'
    });
    await viteServer.listen();
  }

  console.log('--------------------------------');
  console.log('NEXINVEN PLATFORM STARTED (DEV)');
  if (viteServer) {
    console.log(`Frontend URL: http://localhost:${frontendPort}`);
  }
  console.log(`Backend API:  http://localhost:${backendPort}`);
  console.log(`Health:       http://localhost:${backendPort}/api/health`);
  console.log('Migration worker: active');
  console.log('--------------------------------');

  const shutdown = (signal: string) => {
    console.log(`${signal} received. Shutting down NEXINVEN...`);
    stopMigrationWorker();

    const closeBackend = () =>
      backendServer.close(() => {
        void mongoose.disconnect().finally(() => process.exit(0));
      });

    if (viteServer) {
      void viteServer.close().finally(closeBackend);
    } else {
      closeBackend();
    }

    setTimeout(() => process.exit(1), 15000).unref();
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

const isTestEnv =
  process.env.VITEST === 'true' ||
  process.env.NODE_ENV === 'test';

if (!isTestEnv) {
  startServer().catch((error) => {
    console.error('Failed to start NEXINVEN server:', error);
    process.exit(1);
  });
}
