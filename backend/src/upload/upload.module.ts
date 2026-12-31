import { Module } from '@nestjs/common';
import { UploadService } from './upload.service';
import { UploadController } from './upload.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { ConverterModule } from '../converter/converter.module';
import { WorkspaceInterceptor } from '../storage/workspace.interceptor';

@Module({
  imports: [PrismaModule, ConverterModule],
  providers: [UploadService, WorkspaceInterceptor],
  controllers: [UploadController],
})
export class UploadModule {}
