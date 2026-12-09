import { Global, Module } from '@nestjs/common';
import { LocalDiskStorage } from './local-disk.storage';
import { STORAGE_PROVIDER } from './storage-provider';
import { FilesController } from './files.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { TempSweeperService } from './temp-sweeper.service';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [FilesController],
  providers: [{ provide: STORAGE_PROVIDER, useClass: LocalDiskStorage }, TempSweeperService],
  exports: [STORAGE_PROVIDER],
})
export class StorageModule {}
