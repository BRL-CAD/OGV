import { validateEnvironment } from './environment';

describe('environment validation', () => {
  const valid = {
    DATABASE_URL: 'postgresql://localhost/ogv',
    ARCHIVE_ROOT: '/tmp/ogv-archive',
    PUBLIC_BASE_URL: 'http://localhost:3000/',
    FRONTEND_ORIGIN: 'http://localhost:3001',
  };
  it('defaults the storage root and normalizes origins', () => {
    const result = validateEnvironment({ ...valid });
    expect(result.STORAGE_ROOT).toMatch(/\/storage$/);
    expect(result.PUBLIC_BASE_URL).toBe('http://localhost:3000');
  });
  it.each(['DATABASE_URL', 'PUBLIC_BASE_URL', 'FRONTEND_ORIGIN', 'ARCHIVE_ROOT'])(
    'requires %s',
    (key) => {
      expect(() => validateEnvironment({ ...valid, [key]: '' })).toThrow(key);
    }
  );
  it.each(['file:///tmp', 'https://example.com/path', 'https://user:pass@example.com'])(
    'rejects invalid public origin %s',
    (origin) => {
      expect(() => validateEnvironment({ ...valid, PUBLIC_BASE_URL: origin })).toThrow();
    }
  );
  it('rejects an archive inside the active storage root', () => {
    expect(() =>
      validateEnvironment({
        ...valid,
        STORAGE_ROOT: '/tmp/storage',
        ARCHIVE_ROOT: '/tmp/storage/archive',
      })
    ).toThrow('outside');
  });
  it.each([
    'GCV_CONCURRENCY',
    'CONVERSION_REQUEST_TIMEOUT_MS',
    'MIN_FREE_DISK_MB',
    'MAX_CONVERSION_OUTPUT_MB',
    'MAX_CONVERSION_ZIP_MB',
  ])('rejects invalid limit %s', (name) => {
    expect(() => validateEnvironment({ ...valid, [name]: '0' })).toThrow(name);
  });
});
