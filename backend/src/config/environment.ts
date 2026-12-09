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
  return { ...values, STORAGE_ROOT: path.resolve(root) };
}
