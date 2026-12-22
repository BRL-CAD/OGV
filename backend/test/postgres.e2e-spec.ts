import { Server } from 'http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
import { StorageCleanupService, PROCESSING_STALE_MS } from '../src/storage/storage-cleanup.service';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as request from 'supertest';
import * as sharp from 'sharp';
import { PrismaService } from '../src/prisma/prisma.service';
import { ExpirationService } from '../src/services/expiration.service';
import { configureApplication } from '../src/app.setup';

const databaseTests = process.env.TEST_DATABASE_URL ? describe : describe.skip;

databaseTests('PostgreSQL storage integration', () => {
  const schema = `ogv_test_${randomUUID().replace(/-/g, '')}`;
  let app: INestApplication<Server>;
  let prisma: PrismaService;
  let root: string;

  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-postgres-'));
    const url = new URL(process.env.TEST_DATABASE_URL!);
    // All migrations and writes are confined to a fresh schema, never an existing table.
    url.searchParams.set('schema', schema);
    url.searchParams.set('connection_limit', '1');
    process.env.DATABASE_URL = url.toString();
    process.env.STORAGE_ROOT = root;
    process.env.ARCHIVE_ROOT = root + '-archive';
    await fs.mkdir(process.env.ARCHIVE_ROOT);
    await fs.writeFile(path.join(process.env.ARCHIVE_ROOT, '.ogv-archive'), 'test');
    process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
    process.env.FRONTEND_ORIGIN = 'http://localhost:3001';
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      {
        cwd: path.resolve(__dirname, '..'),
        env: process.env,
        stdio: 'pipe',
        timeout: 30000,
      }
    );
    // Reapplying must be harmless; this also checks the committed migration history.
    execFileSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'],
      {
        cwd: path.resolve(__dirname, '..'),
        env: process.env,
        stdio: 'pipe',
        timeout: 30000,
      }
    );
    const { AppModule } = await import('../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApplication(app);
    await app.init();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    try {
      if (prisma) await prisma.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await app?.close();
      if (root) {
        await fs.rm(root, { recursive: true, force: true });
        await fs.rm(root + '-archive', { recursive: true, force: true });
      }
    }
  });

  it('preserves expired legacy Cloudinary rows during local archive cleanup', async () => {
    const row = await prisma.uploadModel.create({
      data: {
        status: 'expired',
        title: 'Legacy',
        description: '',
        category: 'engineering',
        license: 'unknown',
        expiresIn: 1,
        originalFileName: 'part.obj',
        originalFileFormat: 'obj',
        originalFileSize: 1,
        userIP: '',
        originalFileUrl: 'https://res.cloudinary.com/ogv/raw/upload/part.obj',
        convertedFileUrl: 'https://res.cloudinary.com/ogv/raw/upload/part.stl',
        thumbnailUrl: 'https://res.cloudinary.com/ogv/image/upload/part.png',
      },
    });
    await app.get(StorageCleanupService).cleanup();
    expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'expired'
    );
    await expect(fs.access(path.join(root + '-archive', row.id))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
  it('archives all 101 expired uploads in a single weekly run with a one-connection Prisma pool', async () => {
    const ids = Array.from({ length: 101 }, () => randomUUID());
    await prisma.uploadModel.createMany({
      data: ids.map((id) => ({
        id,
        status: 'expired',
        title: 'Batch test',
        description: '',
        category: 'engineering',
        license: 'unknown',
        expiresIn: 1,
        originalFileName: 'part.obj',
        originalFileFormat: 'obj',
        originalFileSize: 1,
        originalFileUrl: `/files/${id}/original`,
        convertedFileUrl: `/files/${id}/converted`,
        thumbnailUrl: `/files/${id}/thumbnail`,
        userIP: '',
      })),
    });
    for (const id of ids) {
      const dir = path.join(root, 'models', id);
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, 'original.obj'), id);
    }

    await app.get(StorageCleanupService).cleanup();

    expect(await prisma.uploadModel.count({ where: { id: { in: ids }, status: 'archived' } })).toBe(
      101
    );
    for (const id of ids) {
      await expect(fs.access(path.join(root, 'models', id))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(
        await fs.readFile(path.join(process.env.ARCHIVE_ROOT!, id, 'original.obj'), 'utf8')
      ).toBe(id);
    }
  });

  it('stores rows before publication and archives expired and abandoned processing assets weekly', async () => {
    const model = await fs.readFile(path.join(__dirname, 'fixtures/tetrahedron.obj'));
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
      .png()
      .toBuffer();
    const upload = () =>
      request(app.getHttpServer())
        .post('/upload/model')
        .field('title', 'PostgreSQL part')
        .field('description', 'Integration test')
        .field('category', 'engineering')
        .field('license', 'unknown')
        .field('expiresIn', '1')
        .attach('file', model, { filename: 'same.obj', contentType: 'text/plain' })
        .attach('thumbnailImage', image, 'thumbnail.png');
    const results = await Promise.all([upload().expect(201), upload().expect(201)]);
    expect(
      new Set(results.map((response) => (response.body as { uploadId: string }).uploadId)).size
    ).toBe(2);
    expect(
      ((await request(app.getHttpServer()).get('/model').expect(200)).body as { count: number })
        .count
    ).toBe(2);
    const id = (results[0].body as { uploadId: string }).uploadId;
    const row = await prisma.uploadModel.findUniqueOrThrow({ where: { id } });
    expect((results[0].body as { data: object }).data).not.toHaveProperty('userIP');
    expect(row.convertedFileUrl).toBe(`/files/${id}/converted`);
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(200);
    await prisma.uploadModel.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - 3_600_001) },
    });
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(410);
    await app.get(ExpirationService).handleExpiredModels();
    expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
    await request(app.getHttpServer()).get(`/model/${id}`).expect(410);
    expect((await fs.readdir(path.join(root, 'models', id))).sort()).toEqual([
      'converted.obj',
      'original.obj',
      'thumbnail.webp',
    ]);
    const crashedId = randomUUID();
    const processingData = {
      ...row,
      id: crashedId,
      thumbnailUrl: `/files/${crashedId}/thumbnail`,
      originalFileUrl: `/files/${crashedId}/original`,
      convertedFileUrl: `/files/${crashedId}/converted`,
    };
    await prisma.createUpload(processingData);
    expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id: crashedId } })).status).toBe(
      'processing'
    );
    await fs.cp(path.join(root, 'models', id), path.join(root, 'models', crashedId), {
      recursive: true,
    });
    await prisma.uploadModel.update({
      where: { id: crashedId },
      data: { createdAt: new Date(Date.now() - PROCESSING_STALE_MS * 2) },
    });
    await request(app.getHttpServer()).get(`/files/${crashedId}/converted`).expect(404);
    const recentId = randomUUID();
    await prisma.createUpload({ ...processingData, id: recentId });
    await fs.cp(path.join(root, 'models', id), path.join(root, 'models', recentId), {
      recursive: true,
    });
    await app.get(StorageCleanupService).cleanup();
    for (const removed of [id, crashedId]) {
      expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id: removed } })).status).toBe(
        removed === crashedId ? 'failed' : 'archived'
      );
      await expect(fs.access(path.join(root, 'models', removed))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      if (removed === id)
        expect(
          await fs.readFile(path.join(process.env.ARCHIVE_ROOT!, removed, 'converted.obj'))
        ).toEqual(model);
      else await expect(fs.access(path.join(process.env.ARCHIVE_ROOT!, removed))).rejects.toThrow();
      await request(app.getHttpServer())
        .get(`/files/${removed}/converted`)
        .expect(removed === id ? 410 : 404);
    }
    expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id: recentId } })).status).toBe(
      'processing'
    );
    await fs.access(path.join(root, 'models', recentId, 'converted.obj'));
    const activeId = (results[1].body as { uploadId: string }).uploadId;
    await request(app.getHttpServer()).get(`/files/${activeId}/converted`).expect(200);

    const racingId = randomUUID();
    await prisma.createUpload({ ...processingData, id: racingId });
    await prisma.uploadModel.update({
      where: { id: racingId },
      data: { createdAt: new Date(Date.now() - PROCESSING_STALE_MS * 2) },
    });
    await fs.cp(path.join(root, 'models', activeId), path.join(root, 'models', racingId), {
      recursive: true,
    });
    await Promise.allSettled([
      prisma.activateUpload(racingId),
      prisma.expireStaleProcessingUploads(new Date(Date.now() - PROCESSING_STALE_MS)),
    ]);
    const raced = await prisma.uploadModel.findUniqueOrThrow({ where: { id: racingId } });
    expect(['active', 'cleanup_pending']).toContain(raced.status);
    await app.get(StorageCleanupService).cleanup();
    if (raced.status === 'active')
      await request(app.getHttpServer()).get(`/files/${racingId}/converted`).expect(200);
    else {
      expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id: racingId } })).status).toBe(
        'failed'
      );
      await expect(prisma.activateUpload(racingId)).rejects.toThrow('no longer processing');
      await expect(fs.access(path.join(root, 'models', racingId))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(fs.access(path.join(process.env.ARCHIVE_ROOT!, racingId))).rejects.toThrow();
    }
    await app.get(StorageCleanupService).cleanup();
    expect(await fs.readFile(path.join(process.env.ARCHIVE_ROOT!, id, 'converted.obj'))).toEqual(
      model
    );
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
  });
  it('retains unpublished failed rows while excluding them from subsequent archive scans', async () => {
    const original = await prisma.uploadModel.findFirstOrThrow();
    const id = randomUUID();
    await prisma.createUpload({ ...original, id });
    await prisma.expireProcessingUpload(id);
    await app.get(StorageCleanupService).cleanup();
    expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id } })).status).toBe('failed');
    expect(await prisma.getExpiredUploadIds()).not.toContainEqual({ id });
    await request(app.getHttpServer()).get(`/model/${id}`).expect(404);
    await request(app.getHttpServer()).get(`/model/${randomUUID()}`).expect(404);
  });
});
