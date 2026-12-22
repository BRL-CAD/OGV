import { Server } from 'http';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as request from 'supertest';
import { FilesController } from './files.controller';
import { LocalDiskStorage } from './local-disk.storage';
import { STORAGE_PROVIDER } from './storage-provider';
import { PrismaService } from '../prisma/prisma.service';

describe('FilesController HTTP', () => {
  let app: INestApplication<Server>;
  let root: string;
  let id: string;
  let row: {
    id: string;
    status: string;
    expiresIn: number;
    createdAt: Date;
    originalFileFormat: string;
    originalFileName: string;
    originalFileUrl: string;
    convertedFileUrl: string;
    thumbnailUrl: string;
  };
  const getRow = jest.fn();

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-files-'));
    id = randomUUID();
    row = {
      id,
      status: 'active',
      expiresIn: 1,
      createdAt: new Date(),
      originalFileFormat: 'obj',
      originalFileName: 'my model.obj',
      originalFileUrl: `/files/${id}/original`,
      convertedFileUrl: `/files/${id}/converted`,
      thumbnailUrl: `/files/${id}/thumbnail`,
    };
    getRow.mockResolvedValue(row);
    const config = new ConfigService({
      STORAGE_ROOT: root,
      ARCHIVE_ROOT: path.join(root, 'test-archive'),
    });
    const storage = new LocalDiskStorage(config);
    await storage.onModuleInit();
    await fs.mkdir(path.join(root, 'test-archive'), { recursive: true });
    await fs.writeFile(path.join(root, 'test-archive', '.ogv-archive'), 'test');
    await fs.mkdir(path.join(root, 'models', id));
    for (const file of ['original.obj', 'converted.obj', 'thumbnail.webp']) {
      await fs.writeFile(path.join(root, 'models', id, file), 'geometry');
    }
    const module = await Test.createTestingModule({
      controllers: [FilesController],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: STORAGE_PROVIDER, useValue: storage },
        { provide: PrismaService, useValue: { getUploadById: getRow } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterEach(async () => {
    await app?.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  it('serves originals as attachments with no-store and nosniff', async () => {
    const response = await request(app.getHttpServer()).get(`/files/${id}/original`).expect(200);
    expect(response.headers['content-disposition']).toContain(
      'attachment; filename="my model.obj"'
    );
    expect(response.headers['content-type']).toContain('model/obj');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
  it.each([
    { remaining: 90, expected: 90 },
    { remaining: 7200, expected: 300 },
    { remaining: 0.5, expected: 0 },
  ])('caps thumbnail caching with $remaining seconds left', async ({ remaining, expected }) => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    row.expiresIn = 3;
    row.createdAt = new Date(now - row.expiresIn * 3_600_000 + remaining * 1000);
    try {
      await request(app.getHttpServer())
        .get(`/files/${id}/thumbnail`)
        .expect('Cache-Control', `private, max-age=${expected}`)
        .expect(200);
    } finally {
      clock.mockRestore();
    }
  });
  it('keeps converted models uncached', async () => {
    await request(app.getHttpServer())
      .get(`/files/${id}/converted`)
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
  });
  it('supports Range and HEAD requests', async () => {
    const response = await request(app.getHttpServer())
      .get(`/files/${id}/converted`)
      .set('Range', 'bytes=0-3')
      .expect(206);
    expect(response.headers['content-range']).toBe('bytes 0-3/8');
    expect(response.headers['content-length']).toBe('4');
    await request(app.getHttpServer())
      .head(`/files/${id}/thumbnail`)
      .expect('Content-Type', /image\/webp/)
      .expect(200);
  });
  it('blocks expired timestamps before the hourly job changes status and retains files', async () => {
    row.createdAt = new Date(Date.now() - 3_600_000);
    await request(app.getHttpServer()).get(`/files/${id}/original`).expect(410);
    expect(await fs.readFile(path.join(root, 'models', id, 'original.obj'), 'utf8')).toBe(
      'geometry'
    );
  });
  it('blocks inactive, missing and missing-file records', async () => {
    row.status = 'expired';
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(410);
    row.status = 'archived';
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(410);
    row.status = 'active';
    await fs.unlink(path.join(root, 'models', id, 'converted.obj'));
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(404);
    getRow.mockResolvedValue(null);
    await request(app.getHttpServer()).get(`/files/${id}/original`).expect(404);
  });
  it('serves an active model independently of stored URL formatting', async () => {
    row.originalFileUrl = '/assets/original';
    row.convertedFileUrl = 'https://assets.example/converted.obj';
    row.thumbnailUrl = '/assets/thumbnail';
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(200);
  });
  it('rejects invalid IDs and file kinds', async () => {
    await request(app.getHttpServer()).get('/files/invalid/converted').expect(400);
    await request(app.getHttpServer()).get(`/files/${id}/other`).expect(400);
  });
});
