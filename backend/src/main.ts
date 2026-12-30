import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { configureApplication } from './app.setup';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  configureApplication(app);
  (app.getHttpServer() as import('http').Server).requestTimeout =
    config.get<number>('CONVERSION_REQUEST_TIMEOUT_MS') ?? 300_000;
  await app.listen(config.get<number>('PORT') ?? 3000);
}
void bootstrap();
