import { diskStorage, FileFilterCallback } from 'multer';
import { InputFormats, ValidImageFormats } from '../../constants';
import { extractFileExtension, validateUploadedFile } from '../../constants/ValidMIME';
import * as fs from 'fs';
import { StorageConfig } from '../../config/storage.config';

export const multerConfig = {
  storage: diskStorage({
    destination: (req, file, callback) => {
      const ext = extractFileExtension(file.originalname);

      let uploadPath: string;

      if (InputFormats.includes(ext)) {
        uploadPath = StorageConfig.RAW_FILES_PATH;
      } else if (ValidImageFormats.includes(ext)) {
        uploadPath = StorageConfig.THUMBNAIL_PATH;
      } else {
        uploadPath = StorageConfig.TEMP_FILES_PATH;
      }
      if (!fs.existsSync(uploadPath)) {
        fs.mkdirSync(uploadPath, { recursive: true });
      }

      callback(null, uploadPath);
    },
    filename: (req, file, callback) => {
      const filename = `${file.originalname}`;
      callback(null, filename);
    },
  }),
  limits: {
    fileSize: 20 * 1024 * 1024,
  },

  fileFilter: (req: Request, file: Express.Multer.File, callback: FileFilterCallback) => {
    const check = validateUploadedFile(file, { allowImages: true });
    if (check.valid) {
      return callback(null, true);
    }

    return callback(null, false);
  },
};
