export type ModelUrls = { thumbnailUrl: string; originalFileUrl: string; convertedFileUrl: string };

export function modelResponse<T extends ModelUrls>(row: T, publicBaseUrl: string): T {
  const withHost = (value: string) =>
    value.startsWith('/files/') ? `${publicBaseUrl}${value}` : value;
  return {
    ...row,
    thumbnailUrl: withHost(row.thumbnailUrl),
    originalFileUrl: withHost(row.originalFileUrl),
    convertedFileUrl: withHost(row.convertedFileUrl),
  };
}
