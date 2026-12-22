import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { InputFormats } from '../constants';
import { MIME_Types } from '../constants/ValidMIME';
import { isModelActive, rejectExpiredModel } from '../model/model-access';
import { STORAGE_PROVIDER, StorageProvider } from './storage-provider';

enum FileKind {
  Original = 'original',
  Converted = 'converted',
  Thumbnail = 'thumbnail',
}

@Controller('files')
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
    private readonly config: ConfigService
  ) {}

  @Get(':uploadId/:kind')
  async download(
    @Param('uploadId', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('kind', new ParseEnumPipe(FileKind)) kind: FileKind,
    @Res() response: Response
  ) {
    // Error responses and model files must always pass a fresh access check.
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const row = await this.prisma.getUploadById(id);
    if (row) rejectExpiredModel(row);
    if (!row || !isModelActive(row)) throw new NotFoundException('File not found');
    if (!InputFormats.includes(row.originalFileFormat))
      throw new NotFoundException('File not found');
    const filename =
      kind === FileKind.Original
        ? `original.${row.originalFileFormat}`
        : kind === FileKind.Converted
          ? 'converted.obj'
          : 'thumbnail.webp';
    const key = `models/${id}/${filename}`;
    try {
      if (!(await this.storage.exists(key))) throw new Error('Missing file');
      await this.storage.pathFor(key);
    } catch {
      throw new NotFoundException('File not found');
    }
    if (kind === FileKind.Thumbnail) {
      const remainingSeconds = Math.floor(
        (row.createdAt.getTime() + row.expiresIn * 3_600_000 - Date.now()) / 1000
      );
      response.setHeader(
        'Cache-Control',
        `private, max-age=${Math.max(0, Math.min(300, remainingSeconds))}`
      );
    }
    if (kind === FileKind.Original) response.attachment(row.originalFileName);
    response.type(
      kind === FileKind.Thumbnail
        ? 'image/webp'
        : kind === FileKind.Converted
          ? 'model/obj'
          : (MIME_Types[row.originalFileFormat] ?? 'application/octet-stream')
    );
    await new Promise<void>((resolve, reject) => {
      response.sendFile(
        key,
        {
          root: this.config.getOrThrow<string>('STORAGE_ROOT'),
          cacheControl: false,
          lastModified: false,
          dotfiles: 'deny',
        },
        (error) => {
          if (error && !response.headersSent && !response.destroyed) {
            const code = (error as NodeJS.ErrnoException).code;
            reject(code === 'ENOENT' ? new NotFoundException('File not found') : error);
          } else {
            if (error && !response.destroyed) response.destroy();
            resolve();
          }
        }
      );
    });
  }
}
