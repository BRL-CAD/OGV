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
