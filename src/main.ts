import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { trustProxy } from './config/env';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Only behind a reverse proxy (docker-compose puts Caddy in front: TRUST_PROXY=1). Exposed
  // directly, trusting X-Forwarded-For would let any client pick its own IP and dodge rate limits.
  app.set('trust proxy', trustProxy(process.env.TRUST_PROXY));
  app.use(helmet());
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'privacy', 'terms', 'delete-account', 'delete-account.js'] });
  app.enableCors({
    // The Android app (Capacitor) always calls from https://localhost; other origins come from env.
    origin: [...new Set(['https://localhost', ...(process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)])],
    credentials: false,
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();

  if (process.env.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Navbat API').setVersion('0.1').addBearerAuth().build(),
    );
    SwaggerModule.setup('docs', app, doc);
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  new Logger('Bootstrap').log(`Navbat API listening on :${port}`);
}

bootstrap();
