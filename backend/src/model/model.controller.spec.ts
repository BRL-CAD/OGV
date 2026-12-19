import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { ModelController } from './model.controller';
import { ModelService } from './model.service';
import { PrismaService } from '../prisma/prisma.service';

describe('ModelController', () => {
  let app: INestApplication<App>;
  let controller: ModelController;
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
    createdAt: '2026-01-01T00:00:00.000Z',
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
      getAllUploads: jest.fn().mockResolvedValue([activeUpload, expiredUpload]),
      getUploadById: jest.fn(),
      getExpiredModels: jest.fn().mockResolvedValue([expiredUpload]),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ModelController],
      providers: [
        ModelService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    controller = module.get<ModelController>(ModelController);
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('returns active uploads on GET /model', async () => {
    const response = await request(app.getHttpServer()).get('/model').expect(200);

    expect(response.body).toEqual({
      success: true,
      data: [activeUpload],
      count: 1,
    });
  });

  it('returns 500 when getAllUploads fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    prismaMock.getAllUploads.mockRejectedValue(new Error('db failure'));

    const response = await request(app.getHttpServer()).get('/model').expect(500);

    expect(response.body).toEqual({
      success: false,
      error: 'db failure',
    });
    errorSpy.mockRestore();
  });

  it('routes GET /model/expired to getExpiredModels instead of :id', async () => {
    const response = await request(app.getHttpServer()).get('/model/expired').expect(200);

    expect(response.body).toEqual({
      success: true,
      data: [expiredUpload],
      count: 1,
    });
    expect(prismaMock.getExpiredModels).toHaveBeenCalledTimes(1);
    expect(prismaMock.getUploadById).not.toHaveBeenCalled();
  });

  it('returns 200 with active upload on GET /model/:id', async () => {
    prismaMock.getUploadById.mockResolvedValue(activeUpload);

    const response = await request(app.getHttpServer()).get('/model/active-1').expect(200);

    expect(response.body).toEqual({
      success: true,
      data: activeUpload,
    });
  });

  it('returns 410 Gone with error JSON for expired uploads on GET /model/:id', async () => {
    prismaMock.getUploadById.mockResolvedValue(expiredUpload);

    const response = await request(app.getHttpServer()).get('/model/expired-1').expect(410);

    expect(response.body).toEqual({
      success: false,
      error: 'Upload has expired',
    });
  });

  it('returns 404 Not Found when upload is missing on GET /model/:id', async () => {
    prismaMock.getUploadById.mockResolvedValue(null);

    const response = await request(app.getHttpServer()).get('/model/missing-id').expect(404);

    expect(response.body).toEqual({
      success: false,
      error: 'Upload not found',
    });
  });

  it('returns 500 when getUploadById fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    prismaMock.getUploadById.mockRejectedValue(new Error('db failure'));

    const response = await request(app.getHttpServer()).get('/model/any-id').expect(500);

    expect(response.body).toEqual({
      success: false,
      error: 'db failure',
    });
    errorSpy.mockRestore();
  });

  it('returns 500 when getExpiredModels fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    prismaMock.getExpiredModels.mockRejectedValue(new Error('db failure'));

    const response = await request(app.getHttpServer()).get('/model/expired').expect(500);

    expect(response.body).toEqual({
      success: false,
      error: 'db failure',
    });
    errorSpy.mockRestore();
  });
});
