import { BadRequestException } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { InputFormats, MaxFileSize, ValidImageFormats } from '../constants';
import { WorkspaceRequest } from './workspace.interceptor';

export function stagedMulterOptions(withThumbnail: boolean): MulterOptions {
  return {
    storage: diskStorage({
      destination: (request, _file, callback) => {
        const workspace = (request as WorkspaceRequest).workspace;
        if (!workspace) return callback(new Error('Upload workspace is missing'), '');
        callback(null, workspace.path);
      },
      filename: (_request, file, callback) => {
        const extension = file.originalname.split('.').pop()!.toLowerCase();
        callback(null, `${randomUUID()}.${extension}`);
      },
    }),
    limits: {
      fileSize: MaxFileSize,
      files: withThumbnail ? 2 : 1,
      fields: 8,
      parts: 10,
      fieldSize: 64 * 1024,
    },
    fileFilter: (_request, file, callback) => {
      const extension = file.originalname.split('.').pop()?.toLowerCase() ?? '';
      const allowed =
        file.fieldname === 'file'
          ? InputFormats
          : withThumbnail && file.fieldname === 'thumbnailImage'
            ? ValidImageFormats
            : [];
      if (!allowed.includes(extension))
        return callback(new BadRequestException('Unsupported file type or field'), false);
      callback(null, true);
    },
  };
}
