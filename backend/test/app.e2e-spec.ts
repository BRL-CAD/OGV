import { Server, request as httpRequest } from 'http';
import { AddressInfo } from 'net';
import { INestApplication, RequestTimeoutException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UploadModel } from '@prisma/client';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as request from 'supertest';
import * as sharp from 'sharp';
import { PrismaService } from '../src/prisma/prisma.service';
import { GcvRunner } from '../src/converter/gcv-runner.service';
import { configureApplication } from '../src/app.setup';

// Full Nest application and real disk/image processing. Database faults are injectable
// here; postgres.e2e-spec.ts verifies the same pipeline with a disposable PostgreSQL schema.
describe('Upload pipeline HTTP', () => {
  let app: INestApplication<Server>;
  let root: string;
  let image: Buffer;
  let model: Buffer;
  const rows = new Map<string, UploadModel>();
  const createUpload = jest.fn((data: Parameters<PrismaService['createUpload']>[0]) => {
    const row: UploadModel = { ...data, status: 'processing', createdAt: new Date() };
    rows.set(row.id, row);
    return Promise.resolve(row);
  });
  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-http-'));
    process.env.STORAGE_ROOT = root;
    process.env.ARCHIVE_ROOT = root + '-archive';
    await fs.mkdir(process.env.ARCHIVE_ROOT);
    await fs.writeFile(path.join(process.env.ARCHIVE_ROOT, '.ogv-archive'), 'test');
    process.env.DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';
    process.env.PUBLIC_BASE_URL = 'http://localhost:3000';
    process.env.FRONTEND_ORIGIN = 'http://localhost:3001';
    const { AppModule } = await import('../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        createUpload,
        activateUpload: (id: string) => {
          const row = rows.get(id)!;
          if (row.status !== 'processing')
            return Promise.reject(new Error('Upload is no longer processing'));
          row.status = 'active';
          row.createdAt = new Date();
          return Promise.resolve(row);
        },
        expireProcessingUpload: (id: string) => {
          const row = rows.get(id);
          if (!row || row.status !== 'processing') return Promise.resolve(false);
          row.status = 'cleanup_pending';
          return Promise.resolve(true);
        },
        markUploadFailed: (id: string) => {
          rows.get(id)!.status = 'failed';
          return Promise.resolve({ count: 1 });
        },
        getAllUploads: () => Promise.resolve([...rows.values()]),
        getUploadById: (id: string) => Promise.resolve(rows.get(id)),
        updateExpiredModels: () => Promise.resolve({ updatedCount: 0 }),
      })
      .compile();
    app = module.createNestApplication();
    app.useLogger(false);
    configureApplication(app);
    await app.listen(0, '127.0.0.1');
    image = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    model = await fs.readFile(path.join(__dirname, 'fixtures/tetrahedron.obj'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    rows.clear();
    const models = path.join(root, 'models');
    for (const entry of await fs.readdir(models))
      await fs.rm(path.join(models, entry), { recursive: true, force: true });
    // Streaming responses may reach the client just before the async cleanup finishes.
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await fs.readdir(path.join(root, 'tmp'))).length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
  });
  afterAll(async () => {
    await app?.close();
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(root + '-archive', { recursive: true, force: true });
    }
  });

  function upload(content = model, filename = 'part.obj') {
    return (
      request(app.getHttpServer())
        .post('/upload/model')
        .field('title', 'Part')
        .field('description', 'Test geometry')
        .field('category', 'engineering')
        .field('license', 'mit')
        .field('expiresIn', '24')
        // Deliberately nonstandard MIME: model validation must remain extension-based.
        .attach('file', content, { filename, contentType: 'application/x-gcv-model' })
        .attach('thumbnailImage', image, 'thumbnail.png')
    );
  }

  it('uploads concurrent identical filenames, serves assets, and returns consistent list/detail URLs', async () => {
    const responses = await Promise.all([
      upload().expect(201),
      upload(Buffer.concat([model, Buffer.from('# second')])).expect(201),
    ]);
    const ids = responses.map((response) => (response.body as { uploadId: string }).uploadId);
    expect(new Set(ids).size).toBe(2);
    const list = await request(app.getHttpServer()).get('/model').expect(200);
    expect((list.body as { count: number }).count).toBe(2);
    for (const id of ids) {
      expect(rows.get(id)!.originalFileUrl).toBe(`/files/${id}/original`);
      expect(rows.get(id)!.userIP).toMatch(/127\.0\.0\.1/);
      const detail = await request(app.getHttpServer()).get(`/model/${id}`).expect(200);
      expect((detail.body as { data: { convertedFileUrl: string } }).data.convertedFileUrl).toBe(
        `http://localhost:3000/files/${id}/converted`
      );
      await request(app.getHttpServer()).get(`/files/${id}/converted`).expect(200);
      await request(app.getHttpServer())
        .get(`/files/${id}/thumbnail`)
        .expect('Content-Type', /image\/webp/)
        .expect(200);
    }
    expect(await fs.readFile(path.join(root, 'models', ids[0], 'original.obj'))).not.toEqual(
      await fs.readFile(path.join(root, 'models', ids[1], 'original.obj'))
    );
  });
  it('rejects ICO thumbnails before creating a processing row', async () => {
    const count = createUpload.mock.calls.length;
    await request(app.getHttpServer())
      .post('/upload/model')
      .field('title', 'ICO test')
      .field('description', 'Unsupported thumbnail')
      .field('category', 'engineering')
      .field('license', 'mit')
      .field('expiresIn', '24')
      .attach('file', model, 'part.obj')
      .attach('thumbnailImage', image, 'thumbnail.ico')
      .expect(400);
    expect(createUpload).toHaveBeenCalledTimes(count);
  });
  it('applies the license default when expiresIn is omitted', async () => {
    const response = await request(app.getHttpServer())
      .post('/upload/model')
      .field('title', 'Default expiry')
      .field('description', 'Test geometry')
      .field('category', 'engineering')
      .field('license', 'unknown')
      .attach('file', model, 'part.obj')
      .attach('thumbnailImage', image, 'thumbnail.png')
      .expect(201);
    const id = (response.body as { uploadId: string }).uploadId;
    expect(rows.get(id)!.expiresIn).toBe(1);
  });
  it.each([
    { license: 'unknown', expiresIn: '2' },
    { license: 'mit', expiresIn: '25' },
    ...['0', '-1', '1.5', 'abc'].map((expiresIn) => ({ license: 'mit', expiresIn })),
  ])(
    'rejects $license expiry $expiresIn with 400 and creates no row',
    async ({ license, expiresIn }) => {
      const count = rows.size;
      const response = await request(app.getHttpServer())
        .post('/upload/model')
        .field('title', 'Invalid expiry')
        .field('description', 'Test geometry')
        .field('category', 'engineering')
        .field('license', license)
        .field('expiresIn', expiresIn)
        .attach('file', model, 'part.obj')
        .attach('thumbnailImage', image, 'thumbnail.png')
        .expect(400);
      if (license === 'unknown') expect(response.body.message).toContain('at most 1 hour');
      expect(rows.size).toBe(count);
    }
  );
  it('cleans staged files after DTO rejection, missing thumbnail, fake image and model size rejection', async () => {
    await upload().field('userIP', 'forged').expect(400);
    await request(app.getHttpServer())
      .post('/upload/model')
      .attach('file', model, 'part.obj')
      .expect(400);
    await request(app.getHttpServer())
      .post('/upload/model')
      .field('title', 'Part')
      .field('description', 'Test')
      .field('category', 'engineering')
      .field('license', 'mit')
      .field('expiresIn', '24')
      .attach('file', model, 'part.obj')
      .attach('thumbnailImage', Buffer.from('fake'), 'fake.png')
      .expect(400);
    await upload(Buffer.alloc(20 * 1024 * 1024 + 1)).expect(413);
    expect([...rows.values()].every((row) => row.status === 'failed')).toBe(true);
    expect(await fs.readdir(path.join(root, 'models'))).toEqual([]);
  });
  it('rolls back on database failure and allows the next upload', async () => {
    createUpload.mockRejectedValueOnce(new Error('Injected database failure'));
    await upload().expect(500);
    expect(await fs.readdir(path.join(root, 'models'))).toEqual([]);
    await upload().expect(201);
  });
  it('cleans conversion inputs on validation failures and process timeouts', async () => {
    await request(app.getHttpServer())
      .post('/converter/upload')
      .field('outputFormat', '["../escape"]')
      .attach('file', model, 'part.obj')
      .expect(400);
    jest
      .spyOn(app.get(GcvRunner), 'run')
      .mockRejectedValueOnce(new RequestTimeoutException('Conversion timed out'));
    await request(app.getHttpServer())
      .post('/converter/upload')
      .field('outputFormat', '["stl"]')
      .attach('file', model, 'part.obj')
      .expect(408);
  });
  it('blocks expiry immediately while retaining every uploaded asset', async () => {
    const response = await upload().expect(201);
    const id = (response.body as { uploadId: string }).uploadId;
    rows.get(id)!.createdAt = new Date(Date.now() - 25 * 3_600_000);
    await request(app.getHttpServer()).get(`/model/${id}`).expect(410);
    for (const kind of ['original', 'converted', 'thumbnail']) {
      await request(app.getHttpServer()).get(`/files/${id}/${kind}`).expect(410);
    }
    expect((await fs.readdir(path.join(root, 'models', id))).sort()).toEqual([
      'converted.obj',
      'original.obj',
      'thumbnail.webp',
    ]);
    expect(
      ((await request(app.getHttpServer()).get('/model').expect(200)).body as { count: number })
        .count
    ).toBe(0);
  });
  it('has no manual expiration endpoints and uses the configured CORS origin', async () => {
    await request(app.getHttpServer()).post('/expiration/check').expect(404);
    await request(app.getHttpServer()).get('/expiration/expired').expect(404);
    await request(app.getHttpServer()).get('/model/expired').expect(400);
    await request(app.getHttpServer())
      .get('/')
      .set('Origin', 'http://localhost:3001')
      .expect('Access-Control-Allow-Origin', 'http://localhost:3001')
      .expect(200, 'OGV-API');
  });
  it('converts real geometry to one file and a ZIP, then publishes a non-OBJ upload', async () => {
    const single = await request(app.getHttpServer())
      .post('/converter/upload')
      .field('outputFormat', 'STL')
      .attach('file', model, { filename: 'part.obj', contentType: 'text/plain' })
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(201);
    expect((single.body as Buffer).length).toBeGreaterThan(0);
    const published = await upload(single.body as Buffer, 'part.stl').expect(201);
    expect(rows.get((published.body as { uploadId: string }).uploadId)!.originalFileFormat).toBe(
      'stl'
    );
    const zip = await request(app.getHttpServer())
      .post('/converter/upload')
      .field('outputFormat', '["stl", "g"]')
      .attach('file', model, 'part.obj')
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(201);
    expect((zip.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });
  it('cleans a conversion workspace when the client aborts a download', async () => {
    jest
      .spyOn(app.get(GcvRunner), 'run')
      .mockImplementationOnce((_input, output) =>
        fs.writeFile(output, Buffer.alloc(4 * 1024 * 1024, 1))
      );
    const boundary = 'ogv-abort-test';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="outputFormat"\r\n\r\n["stl"]\r\n`
      ),
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="part.obj"\r\nContent-Type: text/plain\r\n\r\n`
      ),
      model,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const address = app.getHttpServer().address() as AddressInfo;
    await new Promise<void>((resolve, reject) => {
      const client = httpRequest(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path: '/converter/upload',
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length,
          },
        },
        (response) => {
          response.once('data', () => {
            response.destroy();
            resolve();
          });
          response.once('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ECONNRESET') resolve();
            else reject(error);
          });
        }
      );
      client.once('error', reject);
      client.end(body);
    });
  });
  it('throttles conversion requests before creating workspaces', async () => {
    let response: request.Response | undefined;
    for (let i = 0; i < 101; i++)
      response = await request(app.getHttpServer()).post('/converter/upload');
    expect(response!.status).toBe(429);
  });
});
