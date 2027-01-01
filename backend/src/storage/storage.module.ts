import { Global, Module } from '@nestjs/common';
import { LocalDiskStorage } from './local-disk.storage';
import { STORAGE_PROVIDER } from './storage-provider';
import { FilesController } from './files.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageCleanupService } from './storage-cleanup.service';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [FilesController],
  providers: [{ provide: STORAGE_PROVIDER, useClass: LocalDiskStorage }, StorageCleanupService],
  exports: [STORAGE_PROVIDER],
})
export class StorageModule {}
