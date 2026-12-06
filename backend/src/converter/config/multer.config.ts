import { diskStorage, FileFilterCallback } from 'multer';
import { StorageConfig } from '../../config/storage.config';
import { validateUploadedFile } from '../../constants/ValidMIME';

export const multerConfig = {
  storage: diskStorage({
    destination: StorageConfig.CONVERTER_INPUT_PATH,
    filename: (req, file, callback) => {
      const filename = `${file.originalname}`;
      callback(null, filename);
    },
  }),
  limits: {
    fileSize: 20 * 1024 * 1024,
  },

  fileFilter: (req: Request, file: Express.Multer.File, callback: FileFilterCallback) => {
    const check = validateUploadedFile(file, { allowImages: false });
    if (!check.valid) {
      return callback(null, false);
    }

    callback(null, true);
  },
};
