import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

// Model conversion is limited to 120 seconds. Allow extra time for image processing
// and database operations before treating a processing upload as abandoned.
export const PROCESSING_STALE_MS = 60 * 60 * 1000;

@Injectable()
export class StorageCleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageCleanupService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider
  ) {}

  async onApplicationBootstrap() {
    await this.sweepTemporaryWorkspaces();
  }

  @Cron(CronExpression.EVERY_HOUR, { timeZone: 'UTC' })
  async sweepTemporaryWorkspaces() {
    try {
      await this.storage.sweepWorkspaces(new Date(Date.now() - PROCESSING_STALE_MS));
    } catch (error) {
      this.logger.error('Temporary workspace cleanup failed', error);
    }
  }

  @Cron(CronExpression.EVERY_WEEK, { timeZone: 'UTC' })
  async cleanup() {
    if (this.running) return;
    this.running = true;
    const cutoff = new Date(Date.now() - PROCESSING_STALE_MS);
    try {
      // Single-instance deployment; if multiple backend instances are added, guard this job with an advisory lock on a dedicated pg connection (not the Prisma pool).
      try {
        await this.prisma.updateExpiredModels();
        // The conditional update competes atomically with activation. Only expired
        // rows are eligible for archiving. Pending cleanup rows are deleted separately.
        await this.prisma.expireStaleProcessingUploads(cutoff);
        let pendingId: string | undefined;
        while (true) {
          const pending = await this.prisma.getPendingCleanupIds(pendingId);
          if (!pending.length) break;
          for (const { id } of pending) {
            try {
              await this.storage.delete(`models/${id}`);
              await this.prisma.markUploadFailed(id);
            } catch (error) {
              this.logger.error(`Failed to delete upload ${id}; will retry next week`, error);
            }
          }
          pendingId = pending[pending.length - 1].id;
        }
        let lastSeenId: string | undefined;
        while (true) {
          const uploads = await this.prisma.getExpiredUploadIds(lastSeenId);
          if (!uploads.length) break;
          for (const { id } of uploads) {
            try {
              if (await this.storage.archiveUpload(id)) {
                await this.prisma.markUploadArchived(id);
              } else {
                await this.prisma.markUploadFailed(id);
              }
            } catch (error) {
              this.logger.error(`Failed to archive files for ${id}; will retry next week`, error);
            }
          }
          lastSeenId = uploads[uploads.length - 1].id;
        }
      } finally {
        try {
          await this.storage.sweepWorkspaces(cutoff);
        } catch (error) {
          this.logger.error('Weekly temporary workspace cleanup failed', error);
        }
      }
    } catch (error) {
      this.logger.error('Weekly storage cleanup failed', error);
    } finally {
      this.running = false;
    }
  }
}
