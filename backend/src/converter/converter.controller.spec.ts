import { ConverterController } from './converter.controller';
import { ConverterService } from './converter.service';

describe('ConverterController', () => {
  it('rejects a missing file before invoking conversion', async () => {
    const service = { convertToMultipleFormats: jest.fn() };
    const controller = new ConverterController(service as unknown as ConverterService);
    await expect(
      controller.uploadFile(undefined, { outputFormat: ['obj'] }, {} as never, {} as never)
    ).rejects.toThrow('required');
    expect(service.convertToMultipleFormats).not.toHaveBeenCalled();
  });
});
