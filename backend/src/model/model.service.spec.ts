import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { ModelService } from './model.service';
import { PrismaService } from '../prisma/prisma.service';

const id = randomUUID();
const active = {
  id,
  status: 'active',
  expiresIn: 1,
  createdAt: new Date(),
  thumbnailUrl: `/files/${id}/thumbnail`,
  originalFileUrl: `/files/${id}/original`,
  convertedFileUrl: `/files/${id}/converted`,
};

describe('ModelService', () => {
  const getAllUploads = jest.fn();
  const getUploadById = jest.fn();
  const service = new ModelService(
    { getAllUploads, getUploadById } as unknown as PrismaService,
    new ConfigService({ PUBLIC_BASE_URL: 'https://api.example' })
  );
  it('returns hosted URLs and filters expired timestamps and statuses', async () => {
    getAllUploads.mockResolvedValue([
      active,
      { ...active, status: 'expired' },
      { ...active, createdAt: new Date(Date.now() - 3_600_000) },
    ]);
    const result = await service.getAllUploads();
    expect(result.count).toBe(1);
    expect(result.data[0].convertedFileUrl).toBe(`https://api.example/files/${id}/converted`);
  });
  it('keeps active models available when their stored URL format changes', async () => {
    const model = {
      ...active,
      thumbnailUrl: 'https://assets.example/preview.webp',
      originalFileUrl: '/assets/original',
      convertedFileUrl: '/assets/converted',
    };
    getAllUploads.mockResolvedValue([model]);
    getUploadById.mockResolvedValue(model);
    expect((await service.getAllUploads()).count).toBe(1);
    expect((await service.getUploadById(id)).data.thumbnailUrl).toBe(model.thumbnailUrl);
  });
  it('returns details for an active local model', async () => {
    getUploadById.mockResolvedValue(active);
    expect((await service.getUploadById(id)).data.thumbnailUrl).toBe(
      `https://api.example/files/${id}/thumbnail`
    );
  });
  it.each([
    { ...active, status: 'expired' },
    { ...active, status: 'archived' },
    { ...active, createdAt: new Date(0) },
  ])('returns 410 for expired model %j', async (row) => {
    getUploadById.mockResolvedValue(row);
    await expect(service.getUploadById(id)).rejects.toMatchObject({ status: 410 });
  });
  it.each([null, { ...active, status: 'processing' }, { ...active, status: 'failed' }])(
    'returns 404 for unavailable model %j',
    async (row) => {
      getUploadById.mockResolvedValue(row);
      await expect(service.getUploadById(id)).rejects.toMatchObject({ status: 404 });
    }
  );
});
