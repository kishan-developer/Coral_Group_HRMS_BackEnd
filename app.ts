import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';

import routes from './src/routes';
import { UPLOADS_ROOT } from './src/config/storage.config';
import {
  errorMiddleware,
  notFoundMiddleware,
} from './src/middleware/error.middleware';

dotenv.config();

const app: Application = express();

// Trust first proxy (Nginx / Hostinger VPS reverse proxy) for req.ip & secure cookies
app.set('trust proxy', 1);

// Allow cross-origin loading of uploaded images/assets from Dashboard, FrontEnd & Mobile App
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

const configuredOrigins = [
  process.env.FRONTEND_URL,
  process.env.DASHBOARD_URL,
  ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
  'https://hrms.dashboard.coral-group.cloud',
  'http://localhost:3000',
  'http://localhost:3001',
]
  .map((o) => o?.trim().replace(/\/+$/, ''))
  .filter((o): o is string => Boolean(o));

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, Postman, health checks)
      if (!origin) return callback(null, true);

      const cleanOrigin = origin.replace(/\/+$/, '');

      // Allow localhost / LAN during development
      if (
        process.env.NODE_ENV !== 'production' &&
        (cleanOrigin.includes('localhost') ||
          cleanOrigin.includes('127.0.0.1') ||
          cleanOrigin.includes('192.168.'))
      ) {
        return callback(null, true);
      }

      if (configuredOrigins.includes(cleanOrigin)) {
        return callback(null, true);
      }

      // If no production origins were configured yet, allow with warning rather than hard-locking
      if (configuredOrigins.length === 0) {
        return callback(null, true);
      }

      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
  })
);

// Support larger JSON payloads (e.g. mobile base64 attendance selfies)
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(cookieParser());

// Serve static files (brochures)
const brochurePath =
  process.env.NODE_ENV === 'production'
    ? path.join(__dirname, '../src/BROCHURE')
    : path.join(__dirname, 'src/BROCHURE');
app.use('/brochure', express.static(brochurePath));

// Serve local uploaded files from BackEnd/uploads (both /uploads and /upload paths)
fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
app.use('/uploads', express.static(UPLOADS_ROOT));
app.use('/upload', express.static(UPLOADS_ROOT));

const healthHandler = (_req: Request, res: Response) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    success: dbReady,
    status: dbReady ? 'healthy' : 'degraded',
    database: dbReady ? 'connected' : 'disconnected',
    environment: process.env.NODE_ENV || 'development',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
};

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);
app.get('/api/v1/health', healthHandler);

app.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: 'HRMS API',
    version: '1.0.0',
  });
});

app.use('/api', routes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;
