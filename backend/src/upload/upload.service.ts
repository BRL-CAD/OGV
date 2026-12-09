import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as sharp from 'sharp';
import { UploadRequestDto } from './dto/UploadRequest.dto';
import { ConverterService } from '../converter/converter.service';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE_PROVIDER, StorageProvider } from '../storage/storage-provider';
import { InputFormats } from '../constants';
import { modelResponse } from '../model/model-response';

@Injectable()
export class UploadService {
  constructor(
    private readonly converter: ConverterService,
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly config: ConfigService
  ) {}

  async upload(
    file: Express.Multer.File,
    thumbnail: Express.Multer.File,
    body: UploadRequestDto,
    userIP: string,
    workspace: string
  ) {
    const id = randomUUID();
    const key = `models/${id}`;
    const extension = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (!InputFormats.includes(extension)) throw new BadRequestException('Invalid model format');
    const ready = path.join(workspace, 'ready');
    await fs.mkdir(ready, { mode: 0o700 });
    let published = false;
    try {
      try {
        await sharp(thumbnail.path, {
          limitInputPixels: 40_000_000,
          animated: false,
          failOn: 'warning',
        })
          .rotate()
          .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
          .webp()
          .toFile(path.join(ready, 'thumbnail.webp'));
      } catch {
        throw new BadRequestException('Thumbnail must be a valid image');
      }
      if (extension === 'obj') {
        await fs.copyFile(file.path, path.join(ready, 'converted.obj'));
      } else {
        const converted = await this.converter.convertToMultipleFormats(file, ['obj'], workspace);
        await fs.rename(converted.filePath, path.join(ready, 'converted.obj'));
      }
      await fs.rename(file.path, path.join(ready, `original.${extension}`));
      await this.storage.save(key, ready);
      published = true;
      const row = await this.prisma.createUpload({
        id,
        ...body,
        thumbnailUrl: `/files/${id}/thumbnail`,
        originalFileName: file.originalname,
        originalFileUrl: `/files/${id}/original`,
        originalFileFormat: extension,
        originalFileSize: file.size,
        convertedFileUrl: `/files/${id}/converted`,
        userIP,
      });
      return {
        success: true,
        uploadId: id,
        data: modelResponse(row, this.config.getOrThrow<string>('PUBLIC_BASE_URL')),
      };
    } catch (error) {
      if (published) await this.storage.delete(key);
      throw error;
    }
  }
}
