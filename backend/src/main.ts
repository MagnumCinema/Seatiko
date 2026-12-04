// Sentry first: its instrumentation must load before Nest and the modules it wraps.
import './instrument.js';
import { mkdirSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';
import { listenAddress, type Env } from './config/env.schema.js';
import { createValidationPipe } from './core/http/validation.js';
import { openApiDocument } from './modules/docs/openapi.js';
import { json, type Request, type Response } from 'express';
import { GROQ_PROXY_PATH } from './integrations/groq/groq-proxy.controller.js';

let cachedApp: Promise<NestExpressApplication> | undefined;

/** Cap Nest+DB bootstrap on Vercel so a hung pg socket cannot pin every request on one promise until the 300 s platform kill. */
const APP_INIT_TIMEOUT_MS = process.env.VERCEL ? 25_000 : 0;

async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { instrument: ObserveInstrument, rawBody: true, bodyParser: false });
  // The CRM's AI requests (tool definitions, history) outgrow the 100 KB default; only that
  // internal route gets a larger limit, parsed first so the default parsers skip it.
  app.use(GROQ_PROXY_PATH, json({ limit: '20mb' }));
  app.useBodyParser('json');
  app.useBodyParser('urlencoded', { extended: true });
  app.useGlobalPipes(createValidationPipe());
  // Behind nginx: the client address (rate limits) comes from X-Forwarded-For.
  app.set('trust proxy', true);
  // Same CORS policy as the Go API (any origin; browsers call through nginx anyway).
  app.enableCors({ origin: '*', allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Idempotency-Key'], methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] });
  app.enableShutdownHooks();
  // Local media (no S3_BUCKET): avatars and photos under /uploads, as the Go API.
  const media = app.get(ConfigService<Env, true>);
  if (!media.get('S3_BUCKET', { infer: true })) {
    const uploadDir = media.get('UPLOAD_DIR', { infer: true });
    try {
      mkdirSync(uploadDir, { recursive: true });
      app.useStaticAssets(uploadDir, { prefix: '/uploads/' });
    } catch {
      // Read-only filesystem (e.g. serverless without S3_BUCKET): skip local static serving.
    }
  }
  try {
    const { SwaggerModule } = await import('@nestjs/swagger');
    SwaggerModule.setup('api/docs', app, openApiDocument() as never, { swaggerOptions: { url: '/api/openapi.yaml' } });
  } catch {
    // Optional in serverless bundle without swagger-ui-dist static files; /api/openapi.yaml stays active.
  }
  await app.init();
  return app;
}

function getApp(): Promise<NestExpressApplication> {
  if (!cachedApp) {
    const boot = createApp();
    cachedApp = (
      APP_INIT_TIMEOUT_MS > 0
        ? new Promise<NestExpressApplication>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`app_init_timeout after ${APP_INIT_TIMEOUT_MS}ms`)), APP_INIT_TIMEOUT_MS);
            boot.then(resolve, reject).finally(() => clearTimeout(timer));
          })
        : boot
    ).catch((err) => {
      cachedApp = undefined;
      throw err;
    });
  }
  return cachedApp;
}

export default async function handler(req: Request, res: Response): Promise<void> {
  const app = await getApp();
  const instance = app.getHttpAdapter().getInstance() as (r: Request, s: Response) => void;
  await new Promise<void>((resolve) => {
    res.once('finish', resolve);
    res.once('close', resolve);
    instance(req, res);
  });
}

if (!process.env.VERCEL) {
  void getApp()
    .then(async (app) => {
      const config = app.get(ConfigService<Env, true>);
      const { host, port } = listenAddress({ ADDR: config.get('ADDR', { infer: true }), PORT: config.get('PORT', { infer: true }) });
      await app.listen(port, host ?? '0.0.0.0');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
