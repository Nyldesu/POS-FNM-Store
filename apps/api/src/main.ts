import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('Set JWT_SECRET in .env to a random string of at least 32 characters');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Behind a host's proxy (Render, etc.) every request arrives from the proxy's address.
  // Trusting one hop makes rate limits count each customer and till separately.
  const hops = Number(process.env.TRUST_PROXY ?? 0);
  if (hops > 0) app.set('trust proxy', hops);
  app.use(helmet());
  const origins = (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  app.enableCors({ origin: origins });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`API listening on port ${port} (path /api). Allowed sites: ${origins.join(', ') || 'none'}`, 'Bootstrap');
}
bootstrap();
