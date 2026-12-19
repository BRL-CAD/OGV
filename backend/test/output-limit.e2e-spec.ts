import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GcvRunner } from '../src/converter/gcv-runner.service';

describe('OS conversion file limit', () => {
  it('stops a fake gcv writer at the configured byte limit', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-fsize-'));
    const previousPath = process.env.PATH;
    try {
      await fs.writeFile(
        path.join(root, 'gcv'),
        '#!/bin/sh\nexec dd if=/dev/zero of="$2" bs=1048576 count=3\n',
        { mode: 0o700 }
      );
      process.env.PATH = root + path.delimiter + previousPath;
      const output = path.join(root, 'output.obj');
      const conversion = new GcvRunner(new ConfigService({ MAX_CONVERSION_OUTPUT_MB: 1 })).run(
        'input',
        output
      );
      await expect(conversion).rejects.toMatchObject({
        status: 413,
        message: expect.stringMatching(/output too large/i),
      });
      expect((await fs.stat(output)).size).toBeLessThanOrEqual(1024 * 1024);
    } finally {
      process.env.PATH = previousPath;
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
