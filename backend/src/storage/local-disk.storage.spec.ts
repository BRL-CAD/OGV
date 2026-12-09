import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalDiskStorage } from './local-disk.storage';

describe('LocalDiskStorage', () => {
  let root: string;
  let storage: LocalDiskStorage;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-storage-'));
    storage = new LocalDiskStorage(new ConfigService({ STORAGE_ROOT: root }));
    await storage.onModuleInit();
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('atomically publishes an upload and only removes the requested upload', async () => {
    const first = await storage.createWorkspace();
    const second = await storage.createWorkspace();
    await fs.writeFile(path.join(first.path, 'original.obj'), 'first');
    await fs.writeFile(path.join(second.path, 'original.obj'), 'second');
    await storage.save('models/first', first.path);
    await storage.save('models/second', second.path);
    expect(await storage.exists(first.key)).toBe(false);
    const chunks: Buffer[] = [];
    for await (const chunk of await storage.read('models/first/original.obj'))
      chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('first');
    await storage.delete('models/first');
    expect(await storage.exists('models/second/original.obj')).toBe(true);
  });

  it.each(['../escape', '/absolute', 'models/../../escape', '', 'models\\escape', 'models//x'])(
    'rejects unsafe key %j',
    async (key) => {
      await expect(storage.pathFor(key)).rejects.toThrow('Invalid storage key');
    }
  );

  it('rejects symlink escapes for reading, writing and deletion', async () => {
    await fs.symlink(os.tmpdir(), path.join(root, 'models', 'link'));
    await expect(storage.read('models/link/file')).rejects.toThrow('Symlinks');
    await expect(storage.delete('models/link')).rejects.toThrow('Symlinks');
    const workspace = await storage.createWorkspace();
    await expect(storage.save('models/link/file', workspace.path)).rejects.toThrow('Symlinks');
    await expect(storage.save('models/file', path.join(os.tmpdir(), 'outside'))).rejects.toThrow();
  });

  it('sweeps only old abandoned workspaces, retaining active requests, recent requests and model files', async () => {
    const active = await storage.createWorkspace();
    const abandoned = `tmp/${randomUUID()}`;
    const recent = `tmp/${randomUUID()}`;
    await fs.mkdir(await storage.pathFor(abandoned));
    await fs.mkdir(await storage.pathFor(recent));
    await fs.mkdir(await storage.pathFor('models/retained'));
    const old = new Date(Date.now() - 7_200_000);
    await fs.utimes(active.path, old, old);
    await fs.utimes(await storage.pathFor(abandoned), old, old);
    expect(await storage.sweepWorkspaces(new Date(Date.now() - 3_600_000))).toBe(1);
    expect(await storage.exists(abandoned)).toBe(false);
    expect(await storage.exists(active.key)).toBe(true);
    expect(await storage.exists(recent)).toBe(true);
    expect(await storage.exists('models/retained')).toBe(true);
  });

  it('retains stored models when the storage provider is recreated', async () => {
    const workspace = await storage.createWorkspace();
    await fs.writeFile(path.join(workspace.path, 'original.obj'), 'retained');
    await storage.save('models/existing', workspace.path);
    const restarted = new LocalDiskStorage(new ConfigService({ STORAGE_ROOT: root }));
    await restarted.onModuleInit();
    expect(await restarted.exists('models/existing/original.obj')).toBe(true);
  });

  it('lets the sweeper retry a failed request cleanup', async () => {
    const workspace = await storage.createWorkspace();
    const old = new Date(Date.now() - 7_200_000);
    await fs.utimes(workspace.path, old, old);
    const remove = jest.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('Transient disk error'));
    await expect(storage.delete(workspace.key)).rejects.toThrow('Transient disk error');
    remove.mockRestore();
    expect(await storage.sweepWorkspaces(new Date(Date.now() - 3_600_000))).toBe(1);
  });
});
