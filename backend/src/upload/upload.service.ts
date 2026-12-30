import {
  BadRequestException,
  RequestTimeoutException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as sharp from 'sharp';
import { UploadRequestDto } from './dto/UploadRequest.dto';
import { ConversionContext } from '../converter/gcv-runner.service';
import { ConverterService } from '../converter/converter.service';
import { PrismaService } from '../prisma/prisma.service';
import { STORAGE_PROVIDER, StorageProvider } from '../storage/storage-provider';
import { InputFormats } from '../constants';
import { modelResponse } from '../model/model-response';
import { resolveExpiresIn } from '../config/expiry-policy';

@Injectable()
export class UploadService {
  private readonly logger = new Logger(UploadService.name);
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
    workspace: string,
    context?: ConversionContext
  ) {
    let expiresIn: number;
    try {
      expiresIn = resolveExpiresIn(body.license, body.expiresIn);
    } catch (error) {
      if (error instanceof RangeError) throw new BadRequestException(error.message);
      throw error;
    }
    const id = randomUUID();
    const key = `models/${id}`;
    const extension = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (!InputFormats.includes(extension)) throw new BadRequestException('Invalid model format');
    const ready = path.join(workspace, 'ready');
    await fs.mkdir(ready, { mode: 0o700 });
    let registered = false;
    try {
      await this.prisma.createUpload({
        id,
        ...body,
        expiresIn,
        thumbnailUrl: `/files/${id}/thumbnail`,
        originalFileName: file.originalname,
        originalFileUrl: `/files/${id}/original`,
        originalFileFormat: extension,
        originalFileSize: file.size,
        convertedFileUrl: `/files/${id}/converted`,
        userIP,
      });
      registered = true;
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
        const converted = await this.converter.convertToMultipleFormats(
          file,
          ['obj'],
          workspace,
          context
        );
        await fs.rename(converted.filePath, path.join(ready, 'converted.obj'));
      }
      await fs.rename(file.path, path.join(ready, `original.${extension}`));
      if (context?.signal?.aborted || (context?.deadline && Date.now() >= context.deadline))
        throw new RequestTimeoutException('Upload request deadline exceeded');
      await this.storage.save(key, ready);
      if (context?.signal?.aborted || (context?.deadline && Date.now() >= context.deadline))
        throw new RequestTimeoutException('Upload request deadline exceeded');
      const row = await this.prisma.activateUpload(id);
      return {
        success: true,
        uploadId: id,
        data: modelResponse(row, this.config.getOrThrow<string>('PUBLIC_BASE_URL')),
      };
    } catch (error) {
      if (registered) {
        try {
          // Claim failure before deleting. An activation whose acknowledgement was lost
          // may have committed, in which case its active files must remain available.
          if (await this.prisma.expireProcessingUpload(id)) {
            await this.storage.delete(key);
            await this.prisma.markUploadFailed(id);
          }
        } catch (cleanupError) {
          this.logger.error('Upload cleanup failed; weekly cleanup will retry', cleanupError);
        }
      }
      throw error;
    }
  }
}
