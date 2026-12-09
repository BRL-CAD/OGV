import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

@Injectable()
export class TempSweeperService {
  private readonly logger = new Logger(TempSweeperService.name);
  constructor(@Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep() {
    try {
      const count = await this.storage.sweepWorkspaces(new Date(Date.now() - 3_600_000));
      this.logger.log(`Removed ${count} abandoned temporary workspaces`);
    } catch (error) {
      this.logger.error('Temporary workspace sweep failed', error);
    }
  }
}
