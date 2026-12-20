// Must remain the first import so backend/.env is loaded before any module reads process.env at import time (e.g., cloudinary.config.ts).
import './config/load-env';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { getConfig } from './config/env.validation';
import { configureCloudinary } from './upload/config/cloudinary.config';

async function bootstrap() {
  const config = getConfig();
  configureCloudinary(config);
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: '*', // for test and development
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  await app.listen(config.PORT);
}
bootstrap();
