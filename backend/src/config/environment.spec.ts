import { validateEnvironment } from './environment';

describe('environment validation', () => {
  const valid = {
    DATABASE_URL: 'postgresql://localhost/ogv',
    PUBLIC_BASE_URL: 'http://localhost:3000/',
    FRONTEND_ORIGIN: 'http://localhost:3001',
  };
  it('defaults the storage root and normalizes origins', () => {
    const result = validateEnvironment({ ...valid });
    expect(result.STORAGE_ROOT).toMatch(/\/storage$/);
    expect(result.PUBLIC_BASE_URL).toBe('http://localhost:3000');
  });
  it.each(['DATABASE_URL', 'PUBLIC_BASE_URL', 'FRONTEND_ORIGIN'])('requires %s', (key) => {
    expect(() => validateEnvironment({ ...valid, [key]: '' })).toThrow(key);
  });
  it.each(['file:///tmp', 'https://example.com/path', 'https://user:pass@example.com'])(
    'rejects invalid public origin %s',
    (origin) => {
      expect(() => validateEnvironment({ ...valid, PUBLIC_BASE_URL: origin })).toThrow();
    }
  );
});
