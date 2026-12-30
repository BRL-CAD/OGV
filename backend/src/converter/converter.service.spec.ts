import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConversionRequestDto } from './dto/conversion-request.dto';
import { ConfigService } from '@nestjs/config';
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
    service = new ConverterService({
      run: convert,
    } as unknown as import('./gcv-runner.service').GcvRunner);
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));
  const file = { originalname: 'part.obj', path: '/tmp/input.obj' } as Express.Multer.File;

  it('returns a converted file and produces a ZIP for multiple formats', async () => {
    const single = await service.convertToMultipleFormats(file, ['stl'], root);
    expect(await fs.readFile(single.filePath, 'utf8')).toBe('geometry');
    const multiple = await service.convertToMultipleFormats(file, ['stl', 'ply'], root);
    expect((await fs.readFile(multiple.filePath)).subarray(0, 2).toString()).toBe('PK');
  });
  it('validates and converts more than five supported output formats', async () => {
    const formats = ['stl', 'ply', 'vrml', '3mf', 'asc', 'x'];
    const dto = plainToInstance(ConversionRequestDto, { outputFormat: JSON.stringify(formats) });
    expect(await validate(dto)).toHaveLength(0);
    const result = await service.convertToMultipleFormats(file, dto.outputFormat, root);
    expect(convert).toHaveBeenCalledTimes(formats.length);
    expect((await fs.readFile(result.filePath)).subarray(0, 2).toString()).toBe('PK');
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
  it('rejects oversized output and ZIP files', async () => {
    const runner = {
      run: jest.fn(async (_input: string, output: string) => {
        await fs.writeFile(output, Buffer.alloc(2 * 1024 * 1024, 1));
      }),
    } as unknown as import('./gcv-runner.service').GcvRunner;
    const bounded = new ConverterService(
      runner,
      new ConfigService({ MAX_CONVERSION_OUTPUT_MB: 1 })
    );
    await expect(bounded.convertToMultipleFormats(file, ['stl'], root)).rejects.toMatchObject({
      status: 413,
    });
    const zipBounded = new ConverterService(
      runner,
      new ConfigService({ MAX_CONVERSION_ZIP_MB: 0.00001 })
    );
    await expect(
      zipBounded.convertToMultipleFormats(file, ['stl', 'ply'], root)
    ).rejects.toMatchObject({ status: 413 });
  });
  it('includes ZIP capacity before accepting multiple output formats', async () => {
    const stat = jest
      .spyOn(fs, 'statfs')
      .mockResolvedValue({ bavail: 800, bsize: 1024 * 1024 } as Awaited<
        ReturnType<typeof fs.statfs>
      >);
    try {
      await expect(
        service.convertToMultipleFormats(file, ['stl', 'ply', 'vrml', 'g', '3mf'], root)
      ).rejects.toMatchObject({ status: 507 });
      expect(convert).not.toHaveBeenCalled();
    } finally {
      stat.mockRestore();
    }
  });
  it('rechecks the output and ZIP reserve when a conversion leaves the queue', async () => {
    const stat = jest
      .spyOn(fs, 'statfs')
      .mockResolvedValueOnce({ bavail: 1000, bsize: 1024 * 1024 } as Awaited<
        ReturnType<typeof fs.statfs>
      >)
      .mockResolvedValue({ bavail: 600, bsize: 1024 * 1024 } as Awaited<
        ReturnType<typeof fs.statfs>
      >);
    convert.mockImplementation(async (_input, _output, _timeout, context) => {
      await context.beforeStart();
    });
    try {
      await expect(
        service.convertToMultipleFormats(file, ['stl', 'ply'], root)
      ).rejects.toMatchObject({ status: 507 });
      expect(convert).toHaveBeenCalledTimes(1);
      await expect(fs.access(path.join(root, 'conversion', 'converted.stl'))).rejects.toMatchObject(
        { code: 'ENOENT' }
      );
    } finally {
      stat.mockRestore();
    }
  });
  it('rechecks space before creating the ZIP', async () => {
    const stat = jest
      .spyOn(fs, 'statfs')
      .mockResolvedValueOnce({ bavail: 1000, bsize: 1024 * 1024 } as Awaited<
        ReturnType<typeof fs.statfs>
      >)
      .mockResolvedValue({ bavail: 400, bsize: 1024 * 1024 } as Awaited<
        ReturnType<typeof fs.statfs>
      >);
    try {
      await expect(
        service.convertToMultipleFormats(file, ['stl', 'ply'], root)
      ).rejects.toMatchObject({ status: 507 });
      expect(convert).toHaveBeenCalledTimes(2);
      await expect(fs.access(path.join(root, 'conversion', 'converted.zip'))).rejects.toMatchObject(
        { code: 'ENOENT' }
      );
    } finally {
      stat.mockRestore();
    }
  });
  it('reserves free space for every requested output before running gcv', async () => {
    const stat = jest
      .spyOn(fs, 'statfs')
      .mockResolvedValue({ bavail: 400, bsize: 1024 * 1024 } as Awaited<
        ReturnType<typeof fs.statfs>
      >);
    try {
      const bounded = new ConverterService(
        { run: convert } as unknown as import('./gcv-runner.service').GcvRunner,
        new ConfigService({ MIN_FREE_DISK_MB: 256, MAX_CONVERSION_OUTPUT_MB: 100 })
      );
      await expect(bounded.convertToMultipleFormats(file, ['stl'], root)).resolves.toHaveProperty(
        'filePath'
      );
      convert.mockClear();
      await expect(
        bounded.convertToMultipleFormats(file, ['stl', 'ply'], root)
      ).rejects.toMatchObject({ status: 507 });
    } finally {
      stat.mockRestore();
    }
    expect(convert).not.toHaveBeenCalled();
  });
});
