import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { promises as fs, createWriteStream } from 'fs';
import * as path from 'path';
import * as archiver from 'archiver';
import { InputFormats, OutputFormats } from '../constants';
import { GcvRunner } from './gcv-runner.service';

@Injectable()
export class ConverterService {
  constructor(private readonly runner: GcvRunner) {}

  async convertToMultipleFormats(file: Express.Multer.File, formats: string[], workspace: string) {
    const inputFormat = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (
      !InputFormats.includes(inputFormat) ||
      !formats.length ||
      new Set(formats).size !== formats.length ||
      formats.some((format) => !OutputFormats.includes(format) || format === inputFormat)
    ) {
      throw new BadRequestException('Invalid input or output formats');
    }
    const outputDirectory = path.join(workspace, 'conversion');
    await fs.mkdir(outputDirectory, { recursive: true, mode: 0o700 });
    // Sequential conversion bounds CPU usage and ensures no child is still writing during rollback.
    const files: string[] = [];
    for (const format of formats) {
      const output = path.join(outputDirectory, `converted.${format}`);
      await this.runner.run(file.path, output);
      const info = await fs.lstat(output).catch(() => null);
      if (!info?.isFile() || info.size === 0)
        throw new UnprocessableEntityException('Converter produced no file');
      files.push(output);
    }
    const downloadName = path.parse(path.basename(file.originalname)).name;
    if (files.length === 1)
      return { filePath: files[0], filename: `${downloadName}.${formats[0]}` };
    const zipPath = path.join(outputDirectory, 'converted.zip');
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = archiver('zip', { zlib: { level: 9 } });
      output.once('close', resolve);
      output.once('error', reject);
      archive.once('error', reject);
      archive.once('warning', reject);
      archive.pipe(output);
      files.forEach((file) => archive.file(file, { name: path.basename(file) }));
      void archive.finalize().catch(reject);
    });
    return { filePath: zipPath, filename: `${downloadName}.zip` };
  }
}
