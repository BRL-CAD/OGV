import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import * as path from 'path';
import { StorageProvider } from './storage-provider';

@Injectable()
export class LocalDiskStorage implements StorageProvider, OnModuleInit {
  private readonly root: string;
  private readonly activeWorkspaces = new Set<string>();

  constructor(config: ConfigService) {
    this.root = path.resolve(config.getOrThrow<string>('STORAGE_ROOT'));
  }

  async onModuleInit() {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    for (const key of ['tmp', 'models']) {
      await fs.mkdir(await this.pathFor(key), { recursive: true, mode: 0o700 });
    }
  }

  async pathFor(key: string): Promise<string> {
    if (
      !key ||
      key.includes('\\') ||
      key.includes('\0') ||
      path.isAbsolute(key) ||
      key.split('/').some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error('Invalid storage key');
    }
    const destination = path.resolve(this.root, key);
    if (!destination.startsWith(`${this.root}${path.sep}`)) throw new Error('Invalid storage key');
    // Reject symlinks even when they point inside the root; no storage key may redirect access.
    let current = this.root;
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
        // Another instance may have just completed or swept this request.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return removed;
  }
}
