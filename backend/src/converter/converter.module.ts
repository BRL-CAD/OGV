import { Module } from '@nestjs/common';
import { ConverterService } from './converter.service';
import { ConverterController } from './converter.controller';
import { GcvRunner } from './gcv-runner.service';
import { WorkspaceInterceptor } from '../storage/workspace.interceptor';

@Module({
  providers: [ConverterService, GcvRunner, WorkspaceInterceptor],
  controllers: [ConverterController],
  exports: [ConverterService],
})
export class ConverterModule {}
