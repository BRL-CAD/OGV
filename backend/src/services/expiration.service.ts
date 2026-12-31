import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ExpirationService {
  private readonly logger = new Logger(ExpirationService.name);
  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async handleExpiredModels() {
    try {
      const result = await this.prisma.updateExpiredModels();
      this.logger.log(
        `Marked ${result.updatedCount} models expired; weekly cleanup will archive their files`
      );
    } catch (error) {
      this.logger.error('Error checking expired models', error);
    }
  }
}
