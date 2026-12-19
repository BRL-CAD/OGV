import {
  BadRequestException,
  HttpException,
  Injectable,
  Optional,
  RequestTimeoutException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { promises as fs, createWriteStream } from 'fs';
import * as path from 'path';
import * as archiver from 'archiver';
import { InputFormats, OutputFormats } from '../constants';
import { ConfigService } from '@nestjs/config';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { ConversionContext, GcvRunner } from './gcv-runner.service';

@Injectable()
export class ConverterService {
  constructor(
    private readonly runner: GcvRunner,
    @Optional() private readonly config?: ConfigService
  ) {}

  async convertToMultipleFormats(
    file: Express.Multer.File,
    formats: string[],
    workspace: string,
    context: ConversionContext = {}
  ) {
    context = {
      ...context,
      deadline:
        context.deadline ??
        Date.now() + (this.config?.get<number>('CONVERSION_REQUEST_TIMEOUT_MS') ?? 300_000),
    };
    const checkDeadline = () => {
      if (context.signal?.aborted || Date.now() >= context.deadline!)
        throw new RequestTimeoutException('Conversion request deadline exceeded');
    };
    checkDeadline();
    const inputFormat = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (
      !InputFormats.includes(inputFormat) ||
      !formats.length ||
      formats.length > 5 ||
      new Set(formats).size !== formats.length ||
      formats.some((format) => !OutputFormats.includes(format) || format === inputFormat)
    ) {
      throw new BadRequestException('Invalid input or output formats');
    }
    const zipReserve =
      formats.length > 1 ? (this.config?.get<number>('MAX_CONVERSION_ZIP_MB') ?? 250) : 0;
    const checkSpace = async (remainingOutputs: number) => {
      const disk = await fs.statfs(this.config?.get<string>('STORAGE_ROOT') ?? workspace);
      const required =
        ((this.config?.get<number>('MIN_FREE_DISK_MB') ?? 256) +
          (this.config?.get<number>('MAX_CONVERSION_OUTPUT_MB') ?? 100) * remainingOutputs +
          zipReserve) *
        1024 *
        1024;
      if (disk.bavail * disk.bsize < required) throw new HttpException('Insufficient Storage', 507);
    };
    await checkSpace(formats.length);
    const outputDirectory = path.join(workspace, 'conversion');
    await fs.mkdir(outputDirectory, { recursive: true, mode: 0o700 });
    // Sequential conversion bounds CPU usage and ensures no child is still writing during rollback.
    const files: string[] = [];
    for (const format of formats) {
      const output = path.join(outputDirectory, `converted.${format}`);
      checkDeadline();
      await this.runner.run(file.path, output, undefined, {
        ...context,
        beforeStart: () => checkSpace(formats.length - files.length),
      });
      const info = await fs.lstat(output).catch(() => null);
      if (!info?.isFile() || info.size === 0)
        throw new UnprocessableEntityException('Converter produced no file');
      if (info.size > (this.config?.get<number>('MAX_CONVERSION_OUTPUT_MB') ?? 100) * 1024 * 1024)
        throw new HttpException('Conversion output is too large', 413);
      checkDeadline();
      files.push(output);
    }
    const downloadName = path.parse(path.basename(file.originalname)).name;
    if (files.length === 1)
      return { filePath: files[0], filename: `${downloadName}.${formats[0]}` };
    await checkSpace(0);
    checkDeadline();
    const zipPath = path.join(outputDirectory, 'converted.zip');
    const abort = new AbortController();
    const cancel = () => abort.abort();
    context.signal?.addEventListener('abort', cancel, { once: true });
    if (context.signal?.aborted) abort.abort();
    const timer = setTimeout(cancel, Math.max(0, context.deadline! - Date.now()));
    const archive = archiver('zip', { zlib: { level: 9 } });
    const maxBytes = (this.config?.get<number>('MAX_CONVERSION_ZIP_MB') ?? 250) * 1024 * 1024;
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        callback(
          size > maxBytes ? new HttpException('Conversion ZIP is too large', 413) : null,
          chunk
        );
      },
    });
    archive.on('warning', (error) => archive.destroy(error));
    const output = createWriteStream(zipPath);
    try {
      const writing = pipeline(archive, limit, output, { signal: abort.signal });
      files.forEach((file) => archive.file(file, { name: path.basename(file) }));
      await Promise.all([writing, archive.finalize()]);
      checkDeadline();
    } catch (error) {
      archive.abort();
      output.destroy();
      // Wait for the writer before workspace removal, including cancellation.
      if (!output.closed) await new Promise<void>((resolve) => output.once('close', resolve));
      if (abort.signal.aborted)
        throw new RequestTimeoutException('Conversion request deadline exceeded');
      throw error;
    } finally {
      clearTimeout(timer);
      context.signal?.removeEventListener('abort', cancel);
    }
    return { filePath: zipPath, filename: `${downloadName}.zip` };
  }
}
