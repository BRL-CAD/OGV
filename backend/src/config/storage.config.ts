import { getConfig } from './env.validation';

export const StorageConfig = {
  get UPLOAD_BASE_PATH(): string {
    return getConfig().UPLOAD_BASE_PATH;
  },

  // Upload API paths
  get UPLOAD_API_PATH(): string {
    return getConfig().UPLOAD_API_PATH;
  },
  get RAW_FILES_PATH(): string {
    return getConfig().RAW_FILES_PATH;
  },
  get CONVERTED_TO_OBJ_PATH(): string {
    return getConfig().CONVERTED_TO_OBJ_PATH;
  },
  get THUMBNAIL_PATH(): string {
    return getConfig().THUMBNAIL_PATH;
  },

  // Conversion API paths
  get CONVERSION_API_PATH(): string {
    return getConfig().CONVERSION_API_PATH;
  },
  get CONVERTER_INPUT_PATH(): string {
    return getConfig().CONVERTER_INPUT_PATH;
  },
  get CONVERTER_OUTPUT_PATH(): string {
    return getConfig().CONVERTER_OUTPUT_PATH;
  },

  // Temp files path
  get TEMP_FILES_PATH(): string {
    return getConfig().TEMP_FILES_PATH;
  },
};
