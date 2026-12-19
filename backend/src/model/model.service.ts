import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { isModelActive, rejectExpiredModel } from './model-access';
import { modelResponse } from './model-response';

@Injectable()
export class ModelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  async getAllUploads() {
    const rows = await this.prisma.getAllUploads();
    const data = rows
      .filter((row) => isModelActive(row))
      .map((row) => modelResponse(row, this.config.getOrThrow<string>('PUBLIC_BASE_URL')));
    return { success: true, data, count: data.length };
  }

  async getUploadById(id: string) {
    const row = await this.prisma.getUploadById(id);
    if (row) rejectExpiredModel(row);
    if (!row || !isModelActive(row)) throw new NotFoundException('Upload not found');
    return {
      success: true,
      data: modelResponse(row, this.config.getOrThrow<string>('PUBLIC_BASE_URL')),
    };
  }
}
