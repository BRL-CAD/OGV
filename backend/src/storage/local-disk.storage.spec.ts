import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LocalDiskStorage } from './local-disk.storage';

describe('LocalDiskStorage', () => {
  let root: string;
  let storage: LocalDiskStorage;
  const archiveExists = (key: string) =>
    fs.access(path.join(root, 'test-archive', key)).then(
      () => true,
      () => false
    );
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-storage-'));
    storage = new LocalDiskStorage(
      new ConfigService({ STORAGE_ROOT: root, ARCHIVE_ROOT: path.join(root, 'test-archive') })
    );
    await storage.onModuleInit();
    await fs.mkdir(path.join(root, 'test-archive'), { recursive: true });
    await fs.writeFile(path.join(root, 'test-archive', '.ogv-archive'), 'test');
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

  it('continues sweeping old workspaces after a deletion fails', async () => {
    const old = new Date(Date.now() - 7_200_000);
    const tmp = path.join(root, 'tmp');
    for (let i = 0; i < 3; i++) {
      const dir = path.join(tmp, randomUUID());
      await fs.mkdir(dir);
      await fs.utimes(dir, old, old);
    }
    const rm = jest.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('Permission denied'));
    try {
      expect(await storage.sweepWorkspaces(new Date(Date.now() - 3_600_000))).toBe(2);
      const failedPath = String(rm.mock.calls[0][0]);
      expect(await fs.readdir(tmp)).toEqual([path.basename(failedPath)]);
    } finally {
      rm.mockRestore();
    }
  });

  it('retains stored models when the storage provider is recreated', async () => {
    const workspace = await storage.createWorkspace();
    await fs.writeFile(path.join(workspace.path, 'original.obj'), 'retained');
    await storage.save('models/existing', workspace.path);
    const restarted = new LocalDiskStorage(
      new ConfigService({ STORAGE_ROOT: root, ARCHIVE_ROOT: path.join(root, 'test-archive') })
    );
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

  it('archives all assets atomically and tolerates concurrent and repeated runs', async () => {
    const id = randomUUID();
    const workspace = await storage.createWorkspace();
    const files = ['original.obj', 'converted.obj', 'thumbnail.webp'];
    for (const file of files) await fs.writeFile(path.join(workspace.path, file), file);
    await storage.save(`models/${id}`, workspace.path);
    await Promise.all([storage.archiveUpload(id), storage.archiveUpload(id)]);
    await storage.archiveUpload(id);
    expect(await storage.exists(`models/${id}`)).toBe(false);
    for (const file of files) {
      expect(await fs.readFile(path.join(root, `test-archive/${id}/${file}`), 'utf8')).toBe(file);
    }
    const restarted = new LocalDiskStorage(
      new ConfigService({ STORAGE_ROOT: root, ARCHIVE_ROOT: path.join(root, 'test-archive') })
    );
    await restarted.onModuleInit();
    expect(await archiveExists(`${id}/converted.obj`)).toBe(true);
  });

  it('preserves both folders on an archive collision', async () => {
    const id = randomUUID();
    for (const prefix of ['models', 'test-archive']) {
      await fs.mkdir(await storage.pathFor(`${prefix}/${id}`));
      await fs.writeFile(await storage.pathFor(`${prefix}/${id}/converted.obj`), prefix);
    }
    await expect(storage.archiveUpload(id)).rejects.toThrow('Archive verification failed');
    for (const prefix of ['models', 'test-archive']) {
      expect(
        await fs.readFile(await storage.pathFor(`${prefix}/${id}/converted.obj`), 'utf8')
      ).toBe(prefix);
    }
  });

  it('skips unpublished uploads and rejects unsafe IDs and symlinks', async () => {
    await expect(storage.archiveUpload(randomUUID())).resolves.toBe(false);
    await expect(storage.archiveUpload('../models')).rejects.toThrow('Invalid upload ID');
    const id = randomUUID();
    await fs.mkdir(await storage.pathFor(`models/${id}`));
    await fs.symlink(os.tmpdir(), path.join(root, 'test-archive', id));
    await expect(storage.archiveUpload(id)).rejects.toThrow('Symlinks');
    expect(await storage.exists(`models/${id}`)).toBe(true);
  });
  it('requires the archive mount marker and preserves source files when unavailable', async () => {
    const id = randomUUID();
    await fs.mkdir(path.join(root, 'models', id));
    await fs.unlink(path.join(root, 'test-archive', '.ogv-archive'));
    await expect(storage.archiveUpload(id)).rejects.toThrow();
    expect(await storage.exists(`models/${id}`)).toBe(true);
  });

  it('retries an interrupted source deletion after verifying the complete archive', async () => {
    const id = randomUUID();
    const source = path.join(root, 'models', id);
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'original.obj'), 'original');
    await fs.writeFile(path.join(source, 'converted.obj'), 'converted');
    const originalRm: typeof fs.rm = fs.rm;
    const remove = jest.spyOn(fs, 'rm').mockImplementation(async (target, options) => {
      if (String(target) === source) {
        await fs.unlink(path.join(source, 'original.obj'));
        throw new Error('Interrupted deletion');
      }
      return originalRm(target, options);
    });
    try {
      await expect(storage.archiveUpload(id)).rejects.toThrow('Interrupted deletion');
    } finally {
      remove.mockRestore();
    }
    expect(await storage.archiveUpload(id)).toBe(true);
    expect(await storage.exists(`models/${id}`)).toBe(false);
    expect(await fs.readFile(path.join(root, 'test-archive', id, 'original.obj'), 'utf8')).toBe(
      'original'
    );
  });

  it('rejects uploads before creating a workspace when disk space is low', async () => {
    const stat = jest
      .spyOn(fs, 'statfs')
      .mockResolvedValue({ bavail: 0, bsize: 4096 } as Awaited<ReturnType<typeof fs.statfs>>);
    try {
      await expect(storage.createWorkspace()).rejects.toMatchObject({ status: 507 });
    } finally {
      stat.mockRestore();
    }
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
  });
  it('publishes only verified copies with renames confined to the archive filesystem', async () => {
    const id = randomUUID();
    const source = path.join(root, 'models', id);
    const archive = path.join(root, 'test-archive');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'converted.obj'), 'geometry');
    const rename = jest.spyOn(fs, 'rename');
    try {
      expect(await storage.archiveUpload(id)).toBe(true);
      for (const [from, to] of rename.mock.calls) {
        expect(String(from).startsWith(archive + path.sep)).toBe(true);
        expect(String(to).startsWith(archive + path.sep)).toBe(true);
      }
    } finally {
      rename.mockRestore();
    }
  });
});
