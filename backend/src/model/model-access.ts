import { GoneException } from '@nestjs/common';

export function isModelActive(
  row: { status: string; createdAt: Date; expiresIn: number },
  now = Date.now()
) {
  return (
    row.status === 'active' &&
    row.expiresIn > 0 &&
    row.createdAt.getTime() + row.expiresIn * 3_600_000 > now
  );
}

export function rejectExpiredModel(row: { status: string; createdAt: Date; expiresIn: number }) {
  if (
    ['expired', 'archived'].includes(row.status) ||
    (row.status === 'active' && !isModelActive(row))
  ) {
    throw new GoneException('Model has expired');
  }
}
