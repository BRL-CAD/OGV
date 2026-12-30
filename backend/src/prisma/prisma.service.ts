import { ConflictException, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { UploadModel } from '@prisma/client';

type UploadModelWithoutIP = Omit<UploadModel, 'userIP'>;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      datasources: {
        db: {
          url: process.env.DATABASE_URL,
        },
      },
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  async getAllUploads(): Promise<UploadModelWithoutIP[]> {
    return this.uploadModel.findMany({
      where: { status: 'active' },
      select: {
        id: true,
        thumbnailUrl: true,
        title: true,
        description: true,
        category: true,
        license: true,
        createdAt: true,
        status: true,
        expiresIn: true,
        originalFileName: true,
        originalFileUrl: true,
        originalFileFormat: true,
        originalFileSize: true,
        convertedFileUrl: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  async getUploadById(id: string): Promise<UploadModelWithoutIP | null> {
    return this.uploadModel.findUnique({
      where: { id },
      select: {
        id: true,
        thumbnailUrl: true,
        title: true,
        description: true,
        category: true,
        license: true,
        createdAt: true,
        status: true,
        expiresIn: true,
        originalFileName: true,
        originalFileUrl: true,
        originalFileFormat: true,
        originalFileSize: true,
        convertedFileUrl: true,
      },
    });
  }

  async createUpload(data: {
    id: string;
    thumbnailUrl: string;
    title: string;
    description: string;
    category: string;
    license: string;
    expiresIn: number;
    originalFileName: string;
    originalFileUrl: string;
    originalFileFormat: string;
    originalFileSize: number;
    convertedFileUrl: string;
    userIP: string;
  }): Promise<UploadModel> {
    return this.uploadModel.create({
      data: { ...data, status: 'processing' },
    });
  }

  async activateUpload(id: string): Promise<UploadModelWithoutIP> {
    const result = await this.uploadModel.updateMany({
      where: { id, status: 'processing' },
      data: { status: 'active', createdAt: new Date() },
    });
    if (result.count !== 1) throw new ConflictException('Upload is no longer processing');
    const row = await this.getUploadById(id);
    if (!row) throw new ConflictException('Upload disappeared');
    return row;
  }

  async expireProcessingUpload(id: string): Promise<boolean> {
    const result = await this.uploadModel.updateMany({
      where: { id, status: 'processing' },
      data: { status: 'cleanup_pending' },
    });
    return result.count === 1;
  }

  async expireStaleProcessingUploads(olderThan: Date) {
    return this.uploadModel.updateMany({
      where: { status: 'processing', createdAt: { lt: olderThan } },
      data: { status: 'cleanup_pending' },
    });
  }

  async getExpiredUploadIds(lastSeenId?: string): Promise<{ id: string }[]> {
    return this.uploadModel.findMany({
      where: {
        status: 'expired',
        originalFileUrl: { startsWith: '/files/' },
        ...(lastSeenId ? { id: { gt: lastSeenId } } : {}),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
  }

  async getPendingCleanupIds(lastSeenId?: string): Promise<{ id: string }[]> {
    return this.uploadModel.findMany({
      where: { status: 'cleanup_pending', ...(lastSeenId ? { id: { gt: lastSeenId } } : {}) },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 100,
    });
  }

  async markUploadArchived(id: string) {
    return this.uploadModel.updateMany({
      where: { id, status: 'expired' },
      data: { status: 'archived' },
    });
  }

  async markUploadFailed(id: string) {
    return this.uploadModel.updateMany({
      where: { id, status: { in: ['expired', 'cleanup_pending'] } },
      data: { status: 'failed' },
    });
  }

  async updateExpiredModels(): Promise<{ updatedCount: number }> {
    const models = await this.uploadModel.findMany({
      where: {
        status: 'active',
      },
    });

    const now = new Date();
    const expiredModelIds = models
      .filter((model) => {
        const expirationTime = new Date(
          model.createdAt.getTime() + model.expiresIn * 60 * 60 * 1000
        );
        return now >= expirationTime;
      })
      .map((model) => model.id);

    if (expiredModelIds.length === 0) {
      return { updatedCount: 0 };
    }

    const result = await this.uploadModel.updateMany({
      where: {
        status: 'active',
        id: {
          in: expiredModelIds,
        },
      },
      data: {
        status: 'expired',
      },
    });

    return { updatedCount: result.count };
  }
}
