// Keep UI defaults aligned with backend/src/config/expiry-policy.ts.
// The backend enforces expiry limits for every upload request.
export function getExpiryPolicy(license: string) {
  return license === 'unknown'
    ? { defaultHours: 1, maxHours: 1 }
    : { defaultHours: 24, maxHours: 24 };
}
