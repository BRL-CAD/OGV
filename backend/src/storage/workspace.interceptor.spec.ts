import { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { defer, lastValueFrom } from 'rxjs';
import { LocalDiskStorage } from './local-disk.storage';
import { WorkspaceInterceptor, WorkspaceRequest } from './workspace.interceptor';

describe('WorkspaceInterceptor', () => {
  let root: string;
  let storage: LocalDiskStorage;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'ogv-workspace-'));
    storage = new LocalDiskStorage(new ConfigService({ STORAGE_ROOT: root }));
    await storage.onModuleInit();
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));
  it.each([true, false])(
    'cleans a workspace after success=%s without touching another request',
    async (success) => {
      const other = await storage.createWorkspace();
      const request = {} as WorkspaceRequest;
      const context = { switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext;
      const result = lastValueFrom(
        new WorkspaceInterceptor(storage).intercept(context, {
          handle: () =>
            defer(async () => {
              await fs.writeFile(path.join(request.workspace.path, 'input'), 'content');
              if (!success) throw new Error('failure');
              return 'ok';
            }),
        })
      );
      if (success) await expect(result).resolves.toBe('ok');
      else await expect(result).rejects.toThrow('failure');
      expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([path.basename(other.path)]);
    }
  );
});
