import * as path from 'path';

export function validateEnvironment(values: Record<string, unknown>): Record<string, unknown> {
  for (const name of ['DATABASE_URL', 'PUBLIC_BASE_URL', 'FRONTEND_ORIGIN']) {
    if (typeof values[name] !== 'string' || !values[name].trim()) {
      throw new Error(`${name} is required`);
    }
  }
  const database = new URL(values.DATABASE_URL as string);
  if (!['postgres:', 'postgresql:'].includes(database.protocol)) {
    throw new Error('DATABASE_URL must use PostgreSQL');
  }
  for (const name of ['PUBLIC_BASE_URL', 'FRONTEND_ORIGIN']) {
    const url = new URL(values[name] as string);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    ) {
      throw new Error(`${name} must be an HTTP(S) origin without a path`);
    }
    values[name] = url.origin;
  }
  const root = values.STORAGE_ROOT ?? './storage';
  if (typeof root !== 'string' || !root.trim()) throw new Error('STORAGE_ROOT must be a path');
  const archive = values.ARCHIVE_ROOT;
  if (typeof archive !== 'string' || !archive.trim()) throw new Error('ARCHIVE_ROOT is required');
  const archiveRoot = path.resolve(archive);
  const storageRoot = path.resolve(root);
  if (
    archiveRoot === storageRoot ||
    archiveRoot.startsWith(storageRoot + path.sep) ||
    storageRoot.startsWith(archiveRoot + path.sep)
  ) {
    throw new Error('ARCHIVE_ROOT must be outside STORAGE_ROOT');
  }
  const defaults = {
    GCV_CONCURRENCY: 2,
    GCV_MAX_QUEUE: 20,
    CONVERSION_REQUEST_TIMEOUT_MS: 300000,
    MIN_FREE_DISK_MB: 256,
    MAX_CONVERSION_OUTPUT_MB: 100,
    MAX_CONVERSION_ZIP_MB: 250,
  };
  for (const [name, fallback] of Object.entries(defaults)) {
    const value = Number(values[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < (name === 'GCV_MAX_QUEUE' ? 0 : 1))
      throw new Error(name + ' must be a positive integer');
    values[name] = value;
  }
  return { ...values, STORAGE_ROOT: storageRoot, ARCHIVE_ROOT: archiveRoot };
}
