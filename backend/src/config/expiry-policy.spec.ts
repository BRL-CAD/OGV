import { getExpiryPolicy, resolveExpiresIn, SUPPORTED_LICENSES } from './expiry-policy';

describe('expiry policy', () => {
  it.each(SUPPORTED_LICENSES)('defines a default and maximum for %s', (license) => {
    const hours = license === 'unknown' ? 1 : 24;
    expect(getExpiryPolicy(license)).toEqual({ defaultHours: hours, maxHours: hours });
    expect(resolveExpiresIn(license)).toBe(hours);
    expect(resolveExpiresIn(license, hours)).toBe(hours);
    expect(() => resolveExpiresIn(license, hours + 1)).toThrow();
  });
  it('preserves a shorter supported lifetime', () => {
    expect(resolveExpiresIn('mit', 12)).toBe(12);
  });
  it('rejects unsupported licenses', () => {
    expect(() => resolveExpiresIn('unrecognized')).toThrow('Unsupported license');
  });
});
