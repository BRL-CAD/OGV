import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConverterService } from './converter.service';

describe('ConverterService', () => {
  let root: string;
  let convert: jest.Mock;
  let service: ConverterService;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-convert-'));
    convert = jest.fn(async (_input: string, output: string) => {
      await fs.writeFile(output, 'geometry');
    });
    service = new ConverterService({ run: convert });
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));
  const file = { originalname: 'part.obj', path: '/tmp/input.obj' } as Express.Multer.File;

  it('returns a converted file and produces a ZIP for multiple formats', async () => {
    const single = await service.convertToMultipleFormats(file, ['stl'], root);
    expect(await fs.readFile(single.filePath, 'utf8')).toBe('geometry');
    const multiple = await service.convertToMultipleFormats(file, ['stl', 'ply'], root);
    expect((await fs.readFile(multiple.filePath)).subarray(0, 2).toString()).toBe('PK');
  });
  it.each([
    { formats: [] },
    { formats: ['obj'] },
    { formats: ['stl', 'stl'] },
    { formats: ['../escape'] },
  ])('rejects invalid formats %j', async ({ formats }) => {
    await expect(service.convertToMultipleFormats(file, formats, root)).rejects.toThrow();
    expect(convert).not.toHaveBeenCalled();
  });
  it('rejects missing converter output', async () => {
    convert.mockResolvedValue(undefined);
    await expect(service.convertToMultipleFormats(file, ['stl'], root)).rejects.toThrow(
      'produced no file'
    );
  });
});
