export const SUPPORTED_LICENSES = [
  'unknown',
  'cc0',
  'cc-by',
  'cc-by-sa',
  'mit',
  'gpl',
  'apache',
  'bsd',
  'mpl',
];

const UNKNOWN_EXPIRY = { defaultHours: 1, maxHours: 1 } as const;
const LICENSED_EXPIRY = { defaultHours: 24, maxHours: 24 } as const;

export function getExpiryPolicy(license: string) {
  if (!SUPPORTED_LICENSES.includes(license)) throw new RangeError('Unsupported license');
  return license === 'unknown' ? UNKNOWN_EXPIRY : LICENSED_EXPIRY;
}

export function resolveExpiresIn(license: string, requested?: number): number {
  const policy = getExpiryPolicy(license);
  if (requested === undefined) return policy.defaultHours;
  if (!Number.isInteger(requested) || requested < 1)
    throw new RangeError('Expiry must be a positive whole number of hours');
  if (requested > policy.maxHours) {
    throw new RangeError(
      license === 'unknown'
        ? `Uploads with license 'unknown' can expire after at most ${policy.maxHours} hour`
        : `Uploads can expire after at most ${policy.maxHours} hours`
    );
  }
  return requested;
}
