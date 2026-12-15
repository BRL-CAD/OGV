import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { PrismaService } from '../prisma/prisma.service';
import { LocalDiskStorage } from './local-disk.storage';
import { StorageCleanupService, PROCESSING_STALE_MS } from './storage-cleanup.service';

describe('Weekly storage cleanup', () => {
  let root: string;
  let storage: LocalDiskStorage;
  let service: StorageCleanupService;
  let rows: { id: string; status: string; createdAt: Date }[];
  let claim: jest.Mock;
  let markArchived: jest.Mock;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-weekly-'));
    storage = new LocalDiskStorage(new ConfigService({ STORAGE_ROOT: root }));
    await storage.onModuleInit();
    rows = [];
    markArchived = jest.fn((id: string) => {
      const row = rows.find((row) => row.id === id && row.status === 'expired');
      if (row) row.status = 'archived';
      return Promise.resolve({ count: row ? 1 : 0 });
    });
    claim = jest.fn((cutoff: Date) => {
      for (const row of rows) {
        if (row.status === 'processing' && row.createdAt < cutoff) row.status = 'expired';
      }
      return Promise.resolve({ count: 1 });
    });
    service = new StorageCleanupService(
      {
        updateExpiredModels: () => Promise.resolve({ updatedCount: 0 }),
        expireStaleProcessingUploads: claim,
        markUploadArchived: markArchived,
        getExpiredUploadIds: (after?: string) =>
          Promise.resolve(
            after ? [] : rows.filter((row) => row.status === 'expired').map(({ id }) => ({ id }))
          ),
      } as unknown as PrismaService,
      storage
    );
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));
  async function model(status: string, stale = false) {
    const row = {
      id: randomUUID(),
      status,
      createdAt: new Date(Date.now() - (stale ? PROCESSING_STALE_MS * 2 : 0)),
    };
    rows.push(row);
    await fs.mkdir(await storage.pathFor(`models/${row.id}`));
    await fs.writeFile(await storage.pathFor(`models/${row.id}/converted.obj`), 'geometry');
    return row;
  }

  it('archives expired and crashed processing assets, retaining active and recent processing uploads and all rows', async () => {
    const expired = await model('expired');
    const crashed = await model('processing', true);
    const active = await model('active', true);
    const processing = await model('processing');
    const abandoned = `tmp/${randomUUID()}`;
    await fs.mkdir(await storage.pathFor(abandoned));
    const old = new Date(Date.now() - PROCESSING_STALE_MS * 2);
    await fs.utimes(await storage.pathFor(abandoned), old, old);
    const live = await storage.createWorkspace();
    await service.cleanup();
    expect(await storage.exists(`models/${expired.id}`)).toBe(false);
    expect(await storage.exists(`models/${crashed.id}`)).toBe(false);
    expect(crashed.status).toBe('archived');
    expect(expired.status).toBe('archived');
    for (const row of [expired, crashed]) {
      expect(
        await fs.readFile(await storage.pathFor(`archived/${row.id}/converted.obj`), 'utf8')
      ).toBe('geometry');
    }
    expect(await storage.exists(`models/${active.id}`)).toBe(true);
    expect(await storage.exists(`models/${processing.id}`)).toBe(true);
    expect(await storage.exists(abandoned)).toBe(false);
    expect(await storage.exists(live.key)).toBe(true);
    expect(rows).toHaveLength(4);
    // Subsequent runs leave archived assets intact.
    await service.cleanup();
    expect(rows).toHaveLength(4);
  });

  it('continues past an archive failure and retries its expired row next run', async () => {
    const failed = await model('expired');
    const other = await model('expired');
    const archive = jest
      .spyOn(storage, 'archiveUpload')
      .mockRejectedValueOnce(new Error('Disk unavailable'));
    await service.cleanup();
    expect(await storage.exists(`models/${failed.id}`)).toBe(true);
    expect(failed.status).toBe('expired');
    expect(other.status).toBe('archived');
    expect(await storage.exists(`models/${other.id}`)).toBe(false);
    archive.mockRestore();
    await service.cleanup();
    expect(await storage.exists(`models/${failed.id}`)).toBe(false);
    expect(await storage.exists(`archived/${failed.id}/converted.obj`)).toBe(true);
    expect(await storage.exists(`archived/${other.id}/converted.obj`)).toBe(true);
    expect(failed.status).toBe('archived');
  });

  it('recovers the database status after a successful move and failed database update', async () => {
    const row = await model('expired');
    markArchived.mockRejectedValueOnce(new Error('Database unavailable'));
    await service.cleanup();
    expect(row.status).toBe('expired');
    expect(await storage.exists(`archived/${row.id}/converted.obj`)).toBe(true);
    expect(await storage.exists(`models/${row.id}`)).toBe(false);
    await service.cleanup();
    expect(row.status).toBe('archived');
    markArchived.mockClear();
    await service.cleanup();
    expect(markArchived).not.toHaveBeenCalled();
  });

  it('keeps an expired row when no folder was published or archived', async () => {
    const row = await model('expired');
    await storage.delete(`models/${row.id}`);
    await service.cleanup();
    expect(row.status).toBe('expired');
    expect(markArchived).not.toHaveBeenCalled();
  });

  it('keeps processing files when their status cannot be claimed in the database', async () => {
    const crashed = await model('processing', true);
    claim.mockRejectedValueOnce(new Error('Database unavailable'));
    await service.cleanup();
    expect(await storage.exists(`models/${crashed.id}`)).toBe(true);
    await service.cleanup();
    expect(await storage.exists(`models/${crashed.id}`)).toBe(false);
    expect(await storage.exists(`archived/${crashed.id}/converted.obj`)).toBe(true);
  });
});
