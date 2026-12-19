import { EventEmitter } from 'events';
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
    storage = new LocalDiskStorage(
      new ConfigService({ STORAGE_ROOT: root, ARCHIVE_ROOT: path.join(root, 'test-archive') })
    );
    await storage.onModuleInit();
    await fs.mkdir(path.join(root, 'test-archive'), { recursive: true });
    await fs.writeFile(path.join(root, 'test-archive', '.ogv-archive'), 'test');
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
  it('passes response disconnect cancellation to conversion work before removing its workspace', async () => {
    const request = new EventEmitter() as WorkspaceRequest;
    const response = new EventEmitter();
    const context = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ExecutionContext;
    const result = lastValueFrom(
      new WorkspaceInterceptor(storage).intercept(context, {
        handle: () =>
          defer(
            () =>
              new Promise((resolve) => {
                request.conversion!.signal.addEventListener('abort', () => resolve('cancelled'));
                response.emit('close');
              })
          ),
      })
    );
    await expect(result).rejects.toMatchObject({ status: 408 });
    expect(request.conversion!.signal.aborted).toBe(true);
    expect(await fs.readdir(path.join(root, 'tmp'))).toEqual([]);
    expect(response.listenerCount('close')).toBe(0);
  });
  it('waits for cancelled processing to stop before deleting its workspace', async () => {
    const request = new EventEmitter() as WorkspaceRequest;
    const response = new EventEmitter();
    const context = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ExecutionContext;
    const remove = jest.spyOn(storage, 'delete');
    let stop!: () => void;
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const result = lastValueFrom(
      new WorkspaceInterceptor(storage).intercept(context, {
        handle: () =>
          defer(async () => {
            request.workspaceProcessing = true;
            started();
            await new Promise<void>((resolve) => {
              stop = resolve;
            });
            expect(await storage.exists(request.workspace.key)).toBe(true);
            return 'stopped';
          }),
      })
    );
    const assertion = expect(result).rejects.toMatchObject({ status: 408 });
    try {
      await ready;
      response.emit('close');
      expect(request.conversion!.signal.aborted).toBe(true);
      expect(remove).not.toHaveBeenCalled();
      stop();
      await assertion;
      expect(remove).toHaveBeenCalledTimes(1);
      expect(await storage.exists(request.workspace.key)).toBe(false);
    } finally {
      remove.mockRestore();
    }
  });
  it('closes an overdue request before the deadline timer runs and deletes its workspace once', async () => {
    const workspace = await storage.createWorkspace();
    let now = 1_000;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    const create = jest.spyOn(storage, 'createWorkspace').mockImplementation(async () => {
      now += 20_000;
      return workspace;
    });
    const remove = jest.spyOn(storage, 'delete');
    const request = Object.assign(new EventEmitter(), {
      destroy: jest.fn(),
    }) as unknown as WorkspaceRequest;
    const response = Object.assign(new EventEmitter(), {
      destroy: jest.fn(() => response.emit('close')),
    });
    const context = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ExecutionContext;
    const handle = jest.fn();
    try {
      await lastValueFrom(
        new WorkspaceInterceptor(
          storage,
          new ConfigService({ CONVERSION_REQUEST_TIMEOUT_MS: 10_000 })
        ).intercept(context, { handle })
      );
      expect(request.destroy).toHaveBeenCalledTimes(1);
      expect(response.destroy).toHaveBeenCalledTimes(1);
      expect(request.conversion!.signal.aborted).toBe(true);
      expect(handle).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledWith(workspace.key);
      expect(await storage.exists(workspace.key)).toBe(false);
    } finally {
      clock.mockRestore();
      create.mockRestore();
      remove.mockRestore();
    }
  });
  it('deletes a late workspace once without dispatching the handler after its deadline', async () => {
    const workspace = await storage.createWorkspace();
    const create = jest
      .spyOn(storage, 'createWorkspace')
      .mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(workspace), 50)));
    const remove = jest.spyOn(storage, 'delete');
    const request = Object.assign(new EventEmitter(), {
      destroy: jest.fn(),
    }) as unknown as WorkspaceRequest;
    const response = Object.assign(new EventEmitter(), { destroy: jest.fn() });
    const context = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ExecutionContext;
    const handle = jest.fn();
    try {
      await lastValueFrom(
        new WorkspaceInterceptor(
          storage,
          new ConfigService({ CONVERSION_REQUEST_TIMEOUT_MS: 10 })
        ).intercept(context, { handle })
      );
      expect(handle).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledWith(workspace.key);
      expect(await storage.exists(workspace.key)).toBe(false);
    } finally {
      create.mockRestore();
      remove.mockRestore();
    }
  });
});
