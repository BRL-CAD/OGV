import { Server } from 'http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execFileSync } from 'child_process';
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
    process.env.DATABASE_URL = url.toString();
    process.env.STORAGE_ROOT = root;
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
      if (root) await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('stores files and rows, serves URLs, and retains files after the real expiration job', async () => {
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
    expect(row.convertedFileUrl).toBe(`/files/${id}/converted`);
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(200);
    await prisma.uploadModel.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - 3_600_001) },
    });
    await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(404);
    await app.get(ExpirationService).handleExpiredModels();
    expect((await prisma.uploadModel.findUniqueOrThrow({ where: { id } })).status).toBe('expired');
    await request(app.getHttpServer()).get(`/model/${id}`).expect(404);
    expect((await fs.readdir(path.join(root, 'models', id))).sort()).toEqual([
      'converted.obj',
      'original.obj',
      'thumbnail.webp',
    ]);
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
  });
});
