import { HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID, createHash } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import * as path from 'path';
import { StorageProvider } from './storage-provider';

@Injectable()
export class LocalDiskStorage implements StorageProvider, OnModuleInit {
  private readonly logger = new Logger(LocalDiskStorage.name);
  private readonly root: string;
  private readonly minFreeBytes: number;
  private readonly archiveRoot: string;
  private readonly archiving = new Map<string, Promise<boolean>>();
  private readonly activeWorkspaces = new Set<string>();

  constructor(config: ConfigService) {
    this.root = path.resolve(config.getOrThrow<string>('STORAGE_ROOT'));
    this.archiveRoot = path.resolve(config.getOrThrow<string>('ARCHIVE_ROOT'));
    this.minFreeBytes = (config.get<number>('MIN_FREE_DISK_MB') ?? 256) * 1024 * 1024;
  }

  async onModuleInit() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    for (const key of ['tmp', 'models']) {
      await fs.mkdir(await this.pathFor(key), { recursive: true, mode: 0o700 });
    }
  }

  async pathFor(key: string): Promise<string> {
    return this.pathWithin(this.root, key);
  }

  private async pathWithin(root: string, key: string): Promise<string> {
    if (
      !key ||
      key.includes('\\') ||
      key.includes('\0') ||
      path.isAbsolute(key) ||
      key.split('/').some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error('Invalid storage key');
    }
    const destination = path.resolve(root, key);
    if (!destination.startsWith(`${root}${path.sep}`)) throw new Error('Invalid storage key');
    // Reject symlinks even when they point inside the root; no storage key may redirect access.
    let current = root;
    for (const part of key.split('/')) {
      current = path.join(current, part);
      try {
        if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('Symlinks are not allowed');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return destination;
  }

  async save(key: string, srcPath: string) {
    const relativeSource = path.relative(this.root, path.resolve(srcPath));
    const source = await this.pathFor(relativeSource.split(path.sep).join('/'));
    const destination = await this.pathFor(key);
    if (await this.exists(key)) throw new Error('Storage destination already exists');
    await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await fs.rename(source, destination);
  }

  async delete(prefix: string) {
    try {
      await fs.rm(await this.pathFor(prefix), { recursive: true, force: true });
    } finally {
      // A finished request must be eligible for a later sweep even if removal failed.
      this.activeWorkspaces.delete(prefix);
    }
  }

  private async checkArchive() {
    const archive = await fs.lstat(this.archiveRoot);
    if (!archive.isDirectory() || archive.isSymbolicLink())
      throw new Error('Archive root must be a mounted directory');
    const marker = await this.pathWithin(this.archiveRoot, '.ogv-archive');
    if (!(await fs.lstat(marker)).isFile()) throw new Error('Archive mount marker is missing');
  }

  private async manifest(directory: string): Promise<string> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const filename = path.join(directory, entry.name);
      if (!entry.isFile()) throw new Error('Archive must contain regular files only');
      const info = await fs.lstat(filename);
      if (!info.isFile()) throw new Error('Archive file changed');
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(filename)) hash.update(chunk as Buffer);
      files.push(JSON.stringify([entry.name, info.size, hash.digest('hex')]));
    }
    return JSON.stringify(files);
  }

  archiveUpload(uploadId: string): Promise<boolean> {
    const existing = this.archiving.get(uploadId);
    if (existing) return existing;
    const operation = this.moveToArchive(uploadId).finally(() => this.archiving.delete(uploadId));
    this.archiving.set(uploadId, operation);
    return operation;
  }

  private async moveToArchive(uploadId: string): Promise<boolean> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId)) {
      throw new Error('Invalid upload ID');
    }
    await this.checkArchive();
    const source = await this.pathFor(`models/${uploadId}`);
    const destination = await this.pathWithin(this.archiveRoot, uploadId);
    const present = async (filename: string) => {
      try {
        await fs.lstat(filename);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    };
    if (!(await present(source))) {
      if (!(await present(destination))) return false;
      const manifest = await this.manifest(destination);
      const receipt = await this.pathWithin(this.archiveRoot, `.receipts/${uploadId}`);
      if ((await present(receipt)) && (await fs.readFile(receipt, 'utf8')) !== manifest)
        throw new Error('Archive verification failed');
      return true;
    }
    if (!(await present(destination))) {
      const incoming = await this.pathWithin(this.archiveRoot, '.incoming');
      await fs.mkdir(incoming, { recursive: true, mode: 0o700 });
      // Clear incomplete copies left by a crashed process on an earlier weekly run.
      for (const entry of await fs.readdir(incoming)) {
        if (!entry.startsWith(uploadId + '-')) continue;
        const abandoned = await this.pathWithin(this.archiveRoot, `.incoming/${entry}`);
        if ((await fs.lstat(abandoned)).mtimeMs < Date.now() - 3_600_000) {
          await fs.rm(abandoned, { recursive: true, force: true });
        }
      }
      const stagingRoot = await fs.mkdtemp(path.join(incoming, `${uploadId}-`));
      const staging = path.join(stagingRoot, 'files');
      try {
        await fs.cp(source, staging, {
          recursive: true,
          dereference: false,
          force: false,
          errorOnExist: true,
        });
        const expected = await this.manifest(source);
        if ((await this.manifest(staging)) !== expected)
          throw new Error('Archive verification failed');
        await this.checkArchive();
        try {
          await fs.rename(staging, destination);
        } catch (error) {
          if (!['ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw error;
        }
      } finally {
        await fs.rm(stagingRoot, { recursive: true, force: true });
      }
    }
    // Verify existing archives too, including a retry after publication or source deletion failure.
    const expected = await this.manifest(destination);
    const receipts = await this.pathWithin(this.archiveRoot, '.receipts');
    await fs.mkdir(receipts, { recursive: true, mode: 0o700 });
    const receipt = await this.pathWithin(this.archiveRoot, `.receipts/${uploadId}`);
    if (await present(receipt)) {
      if ((await fs.readFile(receipt, 'utf8')) !== expected)
        throw new Error('Archive verification failed');
    } else {
      if ((await this.manifest(source)) !== expected)
        throw new Error('Archive verification failed');
      // Publish a verification receipt before deleting any source files. This lets a retry
      // finish a recursive deletion interrupted after only some files were removed.
      const temporaryReceipt = receipt + '-' + randomUUID();
      await fs.writeFile(temporaryReceipt, expected, { mode: 0o600 });
      await fs.rename(temporaryReceipt, receipt);
    }
    try {
      const remaining = JSON.parse(await this.manifest(source)) as string[];
      const verified = JSON.parse(expected) as string[];
      if (remaining.some((file) => !verified.includes(file)))
        throw new Error('Archive verification failed');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !(await present(source))) {
        if ((await this.manifest(destination)) !== expected)
          throw new Error('Archive verification failed');
        return true;
      }
      throw error;
    }
    await this.checkArchive();
    await fs.rm(source, { recursive: true, force: true });
    return true;
  }

  async exists(key: string): Promise<boolean> {
    const destination = await this.pathFor(key);
    try {
      await fs.access(destination);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  async read(key: string) {
    return createReadStream(await this.pathFor(key));
  }

  async createWorkspace() {
    const disk = await fs.statfs(this.root);
    if (disk.bavail * disk.bsize < this.minFreeBytes)
      throw new HttpException('Insufficient Storage', 507);
    const key = `tmp/${randomUUID()}`;
    const directory = await this.pathFor(key);
    await fs.mkdir(directory, { mode: 0o700 });
    this.activeWorkspaces.add(key);
    return { key, path: directory };
  }

  async sweepWorkspaces(olderThan: Date) {
    const entries = await fs.readdir(await this.pathFor('tmp'), { withFileTypes: true });
    let removed = 0;
    for (const entry of entries) {
      const key = `tmp/${entry.name}`;
      if (
        !entry.isDirectory() ||
        this.activeWorkspaces.has(key) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(entry.name)
      )
        continue;
      try {
        const info = await fs.lstat(await this.pathFor(key));
        if (info.mtimeMs < olderThan.getTime()) {
          await this.delete(key);
          removed++;
        }
      } catch (error) {
        this.logger.warn(`Failed to clean temporary workspace ${path.join(this.root, key)}`, error);
      }
    }
    return removed;
  }
}
