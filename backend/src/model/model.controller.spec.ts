import { ModelController } from './model.controller';
import { ModelService } from './model.service';

it('propagates unavailable-model errors to the HTTP layer', async () => {
  const service = { getUploadById: jest.fn().mockRejectedValue(new Error('unavailable')) };
  await expect(
    new ModelController(service as unknown as ModelService).getUploadById('id')
  ).rejects.toThrow('unavailable');
});
