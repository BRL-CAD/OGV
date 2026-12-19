import { Test, TestingModule } from '@nestjs/testing';
import { ModelService } from './model.service';
import { PrismaService } from '../prisma/prisma.service';

describe('ModelService', () => {
  let service: ModelService;
  let prismaMock: {
    getAllUploads: jest.Mock;
    getUploadById: jest.Mock;
    getExpiredModels: jest.Mock;
  };

  const activeUpload = {
    id: 'active-1',
    thumbnailUrl: 'https://example.com/thumb.png',
    title: 'Active Model',
    description: 'Active test model',
    category: 'engineering',
    license: 'cc0',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    status: 'active',
    expiresIn: 24,
    originalFileName: 'box.g',
    originalFileUrl: 'https://example.com/box.g',
    originalFileFormat: 'g',
    originalFileSize: 1024,
    convertedFileUrl: 'https://example.com/box.obj',
  };

  const expiredUpload = {
    ...activeUpload,
    id: 'expired-1',
    title: 'Expired Model',
    status: 'expired',
  };

  beforeEach(async () => {
    prismaMock = {
      getAllUploads: jest.fn(),
      getUploadById: jest.fn(),
      getExpiredModels: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ModelService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    service = module.get<ModelService>(ModelService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('returns only active uploads from getAllUploads', async () => {
    prismaMock.getAllUploads.mockResolvedValue([activeUpload, expiredUpload]);

    const result = await service.getAllUploads();

    expect(result).toEqual({
      success: true,
      data: [activeUpload],
      count: 1,
    });
  });

  it('returns Upload has expired for expired uploads in getUploadById', async () => {
    prismaMock.getUploadById.mockResolvedValue(expiredUpload);

    const result = await service.getUploadById('expired-1');

    expect(result).toEqual({
      success: false,
      error: 'Upload has expired',
    });
  });

  it('returns Upload not found when upload does not exist or is inactive', async () => {
    prismaMock.getUploadById.mockResolvedValueOnce(null);
    expect(await service.getUploadById('missing')).toEqual({
      success: false,
      error: 'Upload not found',
    });

    prismaMock.getUploadById.mockResolvedValueOnce({
      ...activeUpload,
      status: 'deleted',
    });
    expect(await service.getUploadById('deleted-1')).toEqual({
      success: false,
      error: 'Upload not found',
    });
  });

  it('returns active upload data from getUploadById', async () => {
    prismaMock.getUploadById.mockResolvedValue(activeUpload);

    const result = await service.getUploadById('active-1');

    expect(result).toEqual({
      success: true,
      data: activeUpload,
    });
  });

  it('returns expired models from getExpiredModels', async () => {
    prismaMock.getExpiredModels.mockResolvedValue([expiredUpload]);

    const result = await service.getExpiredModels();

    expect(result).toEqual({
      success: true,
      data: [expiredUpload],
      count: 1,
    });
  });

  it('returns failure payload when prisma rejects', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    prismaMock.getUploadById.mockRejectedValue(new Error('db down'));

    const result = await service.getUploadById('any');

    expect(result).toEqual({
      success: false,
      error: 'db down',
    });
    errorSpy.mockRestore();
  });
});
