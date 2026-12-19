import { Readable } from 'stream';

export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

export interface StorageProvider {
  // Files and complete upload directories are moved on the same filesystem.
  save(key: string, srcPath: string): Promise<void>;
  delete(prefix: string): Promise<void>;
  archiveUpload(uploadId: string): Promise<boolean>;
  read(key: string): Promise<Readable>;
  exists(key: string): Promise<boolean>;
  pathFor(key: string): Promise<string>;
  createWorkspace(): Promise<{ key: string; path: string }>;
  sweepWorkspaces(olderThan: Date): Promise<number>;
}
