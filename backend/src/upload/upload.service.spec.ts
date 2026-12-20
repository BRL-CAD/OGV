import { UploadModel } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UploadRequestDto } from './dto/UploadRequest.dto';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as sharp from 'sharp';
import { UploadService } from './upload.service';
import { LocalDiskStorage } from '../storage/local-disk.storage';
import { PrismaService } from '../prisma/prisma.service';
import { ConverterService } from '../converter/converter.service';

export const uploadBody = {
  title: 'Part',
  description: 'A model',
  category: 'engineering',
  license: 'mit',
  expiresIn: 24,
};

describe('UploadService', () => {
  let root: string;
  let storage: LocalDiskStorage;
  let create: jest.MockedFunction<PrismaService['createUpload']>;
  let activate: jest.MockedFunction<PrismaService['activateUpload']>;
  let expire: jest.MockedFunction<PrismaService['expireProcessingUpload']>;
  let rows: Map<string, UploadModel>;
  let convert: jest.MockedFunction<ConverterService['convertToMultipleFormats']>;
  let service: UploadService;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-upload-'));
    const config = new ConfigService({
      STORAGE_ROOT: root,
      ARCHIVE_ROOT: root + '-archive',
      PUBLIC_BASE_URL: 'http://localhost:3000',
    });
    storage = new LocalDiskStorage(config);
    await storage.onModuleInit();
    rows = new Map();
    create = jest.fn((data) => {
      const row = { ...data, status: 'processing', createdAt: new Date() };
      rows.set(row.id, row);
      return Promise.resolve(row);
    });
    activate = jest.fn((id) => {
      const row = rows.get(id)!;
      row.status = 'active';
      row.createdAt = new Date();
      return Promise.resolve(row);
    });
    expire = jest.fn((id) => {
      const row = rows.get(id)!;
      if (row.status !== 'processing') return Promise.resolve(false);
      row.status = 'cleanup_pending';
      return Promise.resolve(true);
    });
    convert = jest.fn();
    service = new UploadService(
      { convertToMultipleFormats: convert } as unknown as ConverterService,
      {
        createUpload: create,
        activateUpload: activate,
        expireProcessingUpload: expire,
        markUploadFailed: jest.fn((id: string) => {
          rows.get(id)!.status = 'failed';
          return Promise.resolve({ count: 1 });
        }),
      } as unknown as PrismaService,
      storage,
      config
    );
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));
  async function inputs(content = 'geometry') {
    const workspace = await storage.createWorkspace();
    const modelPath = path.join(workspace.path, 'random.obj');
    const imagePath = path.join(workspace.path, 'image.png');
    await fs.writeFile(modelPath, content);
    await sharp({ create: { width: 1200, height: 600, channels: 3, background: '#ff0000' } })
      .png()
      .toFile(imagePath);
    return {
      workspace,
      file: {
        path: modelPath,
        originalname: 'part.obj',
        size: content.length,
      } as Express.Multer.File,
      thumbnail: { path: imagePath } as Express.Multer.File,
    };
  }
  it('isolates concurrent uploads with identical filenames and stores relative paths', async () => {
    const requests = await Promise.all([inputs('first'), inputs('second')]);
    const results = await Promise.all(
      requests.map((r) =>
        service.upload(r.file, r.thumbnail, uploadBody, '127.0.0.1', r.workspace.path)
      )
    );
    expect(results[0].uploadId).not.toBe(results[1].uploadId);
    for (const [index, result] of results.entries()) {
      const directory = path.join(root, 'models', result.uploadId);
      expect(await fs.readFile(path.join(directory, 'original.obj'), 'utf8')).toBe(
        index ? 'second' : 'first'
      );
      expect(await fs.readFile(path.join(directory, 'converted.obj'), 'utf8')).toBe(
        index ? 'second' : 'first'
      );
      const metadata = await sharp(path.join(directory, 'thumbnail.webp')).metadata();
      expect(metadata.format).toBe('webp');
      expect(metadata.width).toBe(1024);
      expect(result.data.thumbnailUrl).toBe(
        `http://localhost:3000/files/${result.uploadId}/thumbnail`
      );
      expect(create.mock.calls[index][0].thumbnailUrl).toMatch(/^\/files\//);
    }
    expect(convert).not.toHaveBeenCalled();
  });
  it('accepts an expiry duration independently of the selected license', async () => {
    const request = await inputs();
    const body = plainToInstance(UploadRequestDto, { ...uploadBody, expiresIn: '6' });
    expect(await validate(body)).toHaveLength(0);
    await service.upload(
      request.file,
      request.thumbnail,
      body,
      '127.0.0.1',
      request.workspace.path
    );
    expect(create.mock.calls[0][0].expiresIn).toBe(6);
    body.expiresIn = 0;
    expect(await validate(body)).not.toHaveLength(0);
  });
  it.each([
    { license: 'unknown', requested: undefined, expected: 1 },
    { license: 'mit', requested: undefined, expected: 24 },
    { license: 'mit', requested: 12, expected: 12 },
  ])(
    'resolves expiry for $license with $requested hours',
    async ({ license, requested, expected }) => {
      const request = await inputs();
      const body = plainToInstance(UploadRequestDto, {
        ...uploadBody,
        license,
        expiresIn: requested,
      });
      expect(await validate(body)).toHaveLength(0);
      await service.upload(
        request.file,
        request.thumbnail,
        body,
        '127.0.0.1',
        request.workspace.path
      );
      expect(create.mock.calls[0][0].expiresIn).toBe(expected);
    }
  );
  it.each([
    {
      license: 'unknown',
      expiresIn: 2,
      message: "Uploads with license 'unknown' can expire after at most 1 hour",
    },
    { license: 'mit', expiresIn: 25, message: 'Uploads can expire after at most 24 hours' },
    { license: 'unrecognized', expiresIn: 1, message: 'Unsupported license' },
  ])(
    'rejects invalid expiry policy for $license before registration',
    async ({ license, expiresIn, message }) => {
      const request = await inputs();
      await expect(
        service.upload(
          request.file,
          request.thumbnail,
          { ...uploadBody, license, expiresIn },
          '127.0.0.1',
          request.workspace.path
        )
      ).rejects.toMatchObject({ status: 400, message });
      expect(create).not.toHaveBeenCalled();
    }
  );
  it.each([0, -1, 1.5, 'abc'])(
    'rejects invalid duration %s during validation',
    async (expiresIn) => {
      const body = plainToInstance(UploadRequestDto, { ...uploadBody, expiresIn });
      expect((await validate(body)).some((error) => error.property === 'expiresIn')).toBe(true);
    }
  );
  it('does not publish files when processing registration fails', async () => {
    const existing = await inputs();
    const first = await service.upload(
      existing.file,
      existing.thumbnail,
      uploadBody,
      '127.0.0.1',
      existing.workspace.path
    );
    create.mockRejectedValueOnce(new Error('database unavailable'));
    const failed = await inputs();
    await expect(
      service.upload(failed.file, failed.thumbnail, uploadBody, '127.0.0.1', failed.workspace.path)
    ).rejects.toThrow('database unavailable');
    expect(await fs.readdir(path.join(root, 'models'))).toEqual([first.uploadId]);
  });
  it('rejects fake images before conversion or publishing', async () => {
    const request = await inputs();
    await fs.writeFile(request.thumbnail.path, 'not an image');
    await expect(
      service.upload(
        request.file,
        request.thumbnail,
        uploadBody,
        '127.0.0.1',
        request.workspace.path
      )
    ).rejects.toThrow('valid image');
    expect(await fs.readdir(path.join(root, 'models'))).toEqual([]);
    expect([...rows.values()].every((row) => row.status === 'failed')).toBe(true);
    expect(activate).not.toHaveBeenCalled();
  });
  it('does not publish assets on conversion failure', async () => {
    const request = await inputs();
    request.file.originalname = 'part.stl';
    convert.mockRejectedValue(new Error('conversion failed'));
    await expect(
      service.upload(
        request.file,
        request.thumbnail,
        uploadBody,
        '127.0.0.1',
        request.workspace.path
      )
    ).rejects.toThrow('conversion failed');
    expect(await fs.readdir(path.join(root, 'models'))).toEqual([]);
    expect([...rows.values()].every((row) => row.status === 'failed')).toBe(true);
    expect(activate).not.toHaveBeenCalled();
  });
  it('registers processing before publishing and activates after all assets are published', async () => {
    const input = await inputs();
    const publish = jest.spyOn(storage, 'save');
    const result = await service.upload(
      input.file,
      input.thumbnail,
      uploadBody,
      '127.0.0.1',
      input.workspace.path
    );
    expect(result.data.status).toBe('active');
    expect(create.mock.invocationCallOrder[0]).toBeLessThan(publish.mock.invocationCallOrder[0]);
    expect(publish.mock.invocationCallOrder[0]).toBeLessThan(activate.mock.invocationCallOrder[0]);
    publish.mockRestore();
  });
  it('removes published files and expires a processing row on activation failure', async () => {
    const input = await inputs();
    activate.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(
      service.upload(input.file, input.thumbnail, uploadBody, '127.0.0.1', input.workspace.path)
    ).rejects.toThrow('database unavailable');
    expect(await fs.readdir(path.join(root, 'models'))).toEqual([]);
    expect([...rows.values()][0].status).toBe('failed');
  });
  it('retains active files if the activation acknowledgement is lost', async () => {
    const input = await inputs();
    activate.mockImplementationOnce((id) => {
      rows.get(id)!.status = 'active';
      return Promise.reject(new Error('acknowledgement lost'));
    });
    await expect(
      service.upload(input.file, input.thumbnail, uploadBody, '127.0.0.1', input.workspace.path)
    ).rejects.toThrow('acknowledgement lost');
    const row = [...rows.values()][0];
    expect(row.status).toBe('active');
    expect(await storage.exists(`models/${row.id}/converted.obj`)).toBe(true);
  });
  it('converts non-OBJ input and publishes the output', async () => {
    const request = await inputs();
    request.file.originalname = 'part.stl';
    convert.mockImplementation(async () => {
      const output = path.join(request.workspace.path, 'converted.obj');
      await fs.writeFile(output, 'converted geometry');
      return { filePath: output, filename: 'converted.obj' };
    });
    const result = await service.upload(
      request.file,
      request.thumbnail,
      uploadBody,
      '127.0.0.1',
      request.workspace.path
    );
    expect(
      await fs.readFile(path.join(root, 'models', result.uploadId, 'converted.obj'), 'utf8')
    ).toBe('converted geometry');
  });
  it('leaves failed publication expired for cleanup when file deletion fails', async () => {
    const input = await inputs();
    activate.mockRejectedValueOnce(new Error('Activation failed'));
    const remove = jest
      .spyOn(storage, 'delete')
      .mockRejectedValueOnce(new Error('Disk unavailable'));
    try {
      await expect(
        service.upload(input.file, input.thumbnail, uploadBody, '127.0.0.1', input.workspace.path)
      ).rejects.toThrow('Activation failed');
      const row = [...rows.values()][0];
      expect(row.status).toBe('cleanup_pending');
      expect(await storage.exists(`models/${row.id}/converted.obj`)).toBe(true);
    } finally {
      remove.mockRestore();
    }
  });
});
