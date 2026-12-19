import { UploadController } from './upload.controller';
import { UploadService } from './upload.service';

it('rejects missing multipart files without accessing an empty array', async () => {
  const service = { upload: jest.fn() };
  const controller = new UploadController(service as unknown as UploadService);
  await expect(controller.uploadModel(undefined, {} as never, {} as never)).rejects.toThrow(
    'required'
  );
  expect(service.upload).not.toHaveBeenCalled();
});
