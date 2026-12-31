import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';
import { validateEnvironment } from './config/environment';
import { StorageModule } from './storage/storage.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConverterModule } from './converter/converter.module';
import { PrismaModule } from './prisma/prisma.module';
import { UploadModule } from './upload/upload.module';
import { ModelModule } from './model/model.module';
import { ExpirationService } from './services/expiration.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    StorageModule,
    ThrottlerModule.forRoot([{ ttl: 600000, limit: 100 }]),
    ScheduleModule.forRoot(),
    ConverterModule,
    PrismaModule,
    UploadModule,
    ModelModule,
  ],
  controllers: [AppController],
  providers: [AppService, ExpirationService],
})
export class AppModule {}
