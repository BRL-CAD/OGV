import { env } from 'process';

function resolvePathEnv(key: string, defaultPath: string): string {
  const value = env[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : defaultPath;
}

export const StorageConfig = {
  get UPLOAD_BASE_PATH(): string {
    return resolvePathEnv('UPLOAD_BASE_PATH', './uploads');
  },

  // Upload API paths
  get UPLOAD_API_PATH(): string {
    return resolvePathEnv('UPLOAD_API_PATH', './uploads/upload-api');
  },
  get RAW_FILES_PATH(): string {
    return resolvePathEnv('RAW_FILES_PATH', './uploads/upload-api/raw');
  },
  get CONVERTED_TO_OBJ_PATH(): string {
    return resolvePathEnv('CONVERTED_TO_OBJ_PATH', './uploads/upload-api/converted-to-obj');
  },
  get THUMBNAIL_PATH(): string {
    return resolvePathEnv('THUMBNAIL_PATH', './uploads/upload-api/thumbnails');
  },

  // Conversion API paths
  get CONVERSION_API_PATH(): string {
    return resolvePathEnv('CONVERSION_API_PATH', './uploads/conversion-api');
  },
  get CONVERTER_INPUT_PATH(): string {
    return resolvePathEnv('CONVERTER_INPUT_PATH', './uploads/conversion-api/inputs');
  },
  get CONVERTER_OUTPUT_PATH(): string {
    return resolvePathEnv('CONVERTER_OUTPUT_PATH', './uploads/conversion-api/outputs');
  },

  // Temp files path
  get TEMP_FILES_PATH(): string {
    return resolvePathEnv('TEMP_FILES_PATH', './uploads/temp');
  },
};
