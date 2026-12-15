import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

// Model conversion is limited to 120 seconds. Allow extra time for image processing
// and database operations before treating a processing upload as abandoned.
export const PROCESSING_STALE_MS = 60 * 60 * 1000;

@Injectable()
export class StorageCleanupService {
  private readonly logger = new Logger(StorageCleanupService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider
  ) {}

  @Cron(CronExpression.EVERY_WEEK, { timeZone: 'UTC' })
  async cleanup() {
    if (this.running) return;
    this.running = true;
    const cutoff = new Date(Date.now() - PROCESSING_STALE_MS);
    try {
      await this.prisma.updateExpiredModels();
      // The conditional update competes atomically with activation. Only expired
      // rows are eligible for archiving, so cleanup cannot move an active upload.
      await this.prisma.expireStaleProcessingUploads(cutoff);
      let lastSeenId: string | undefined;
      while (true) {
        const uploads = await this.prisma.getExpiredUploadIds(lastSeenId);
        if (!uploads.length) break;
        for (const { id } of uploads) {
          try {
            await this.storage.archiveUpload(id);
            // A retry also completes the status update if an earlier move succeeded.
            if (await this.storage.exists(`archived/${id}`)) {
              await this.prisma.markUploadArchived(id);
            }
          } catch (error) {
            this.logger.error(`Failed to archive files for ${id}; will retry next week`, error);
          }
        }
        lastSeenId = uploads[uploads.length - 1].id;
      }
    } catch (error) {
      this.logger.error('Weekly storage cleanup failed', error);
    } finally {
      try {
        await this.storage.sweepWorkspaces(cutoff);
      } catch (error) {
        this.logger.error('Weekly temporary workspace cleanup failed', error);
      }
      this.running = false;
    }
  }
}
